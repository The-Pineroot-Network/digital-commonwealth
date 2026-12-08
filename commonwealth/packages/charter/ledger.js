'use strict';

const crypto = require('node:crypto');
const {
  canonicalJson,
  sha256Hex,
  toExactBuffer,
  ed25519KeypairFromSeed,
  signDomain,
  verifyDomain
} = require('./crypto');
const { decodeAndVerifyInvite } = require('./invites');

const CHARTER_OP_DOMAIN = 'cw:charter-op:v1';
const APP_MANIFEST_DOMAIN = 'cw:app-manifest:v1';
const DISSENT_FORBIDDEN_RE = /disagree|dissent|criticis[em]|partisan|ideolog/i;

class CharterInvariantError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CharterInvariantError';
  }
}

class GovernanceThresholdError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GovernanceThresholdError';
  }
}

/**
 * Create a co-signed governance operation for CharterLedger.
 */
function createSignedCharterOp({
  opId = null,
  seq,
  timestamp = Math.floor(Date.now() / 1000),
  type,
  payload,
  signers = []
}) {
  if (!Number.isInteger(seq) || seq < 0) {
    throw new TypeError('seq must be a non-negative integer');
  }
  if (typeof type !== 'string' || type.length === 0) {
    throw new TypeError('type must be a non-empty string');
  }
  if (!payload || typeof payload !== 'object') {
    throw new TypeError('payload must be an object');
  }

  const resolvedOpId = opId || crypto.randomBytes(12).toString('hex');
  const opBody = {
    opId: resolvedOpId,
    seq,
    timestamp,
    type,
    payload
  };

  const signatures = [];
  for (const signer of signers) {
    const stewardId = signer.stewardId || signer.memberId || signer.id;
    const seedHex = signer.seedHex || signer.ed25519SeedHex;
    if (!stewardId || !seedHex) {
      throw new TypeError('Each signer must provide stewardId (or id) and seedHex');
    }
    const kp = ed25519KeypairFromSeed(seedHex);
    const signature = signDomain(CHARTER_OP_DOMAIN, opBody, kp.seedHex);
    signatures.push({
      stewardId,
      stewardPub: kp.publicKeyHex,
      signature
    });
  }

  return {
    ...opBody,
    signatures
  };
}

function validateDueProcessPayload(payload, actionName) {
  if (
    typeof payload.ruleCitation !== 'string' ||
    payload.ruleCitation.trim().length === 0 ||
    typeof payload.evidenceDigest !== 'string' ||
    payload.evidenceDigest.trim().length === 0 ||
    typeof payload.reasonSummary !== 'string' ||
    payload.reasonSummary.trim().length === 0
  ) {
    throw new CharterInvariantError(
      `${actionName} requires due-process fields: ruleCitation, evidenceDigest and reasonSummary`
    );
  }
  if (typeof payload.appealWindowSeconds !== 'number' || payload.appealWindowSeconds < 86400) {
    throw new CharterInvariantError(
      `${actionName} requires appealWindowSeconds >= 86400 (24 hours minimum)`
    );
  }
  if (DISSENT_FORBIDDEN_RE.test(payload.reasonSummary) || DISSENT_FORBIDDEN_RE.test(payload.ruleCitation)) {
    throw new CharterInvariantError(
      'Charter Invariant 01 §I violation: peaceful dissent, criticism or ideological disagreement cannot be grounds for revocation'
    );
  }
}

class CharterLedger {
  constructor() {
    this._initialized = false;
    this._commonwealthName = null;
    this._charterPub = null;
    this._threshold = 0;
    this._stewards = new Map();
    this._members = new Map();
    this._appManifests = new Map();
    this._usedInviteNonces = new Set();
    this._appliedOps = new Map();
    this._auditLog = [];
  }

  /**
   * Deterministically reduce a list of governance entries from one or more steward feeds.
   */
  static fromEntries(entries) {
    if (!Array.isArray(entries)) {
      throw new TypeError('entries must be an array');
    }
    const ordered = [...entries].sort((a, b) => {
      if (a.type === 'GENESIS' && b.type !== 'GENESIS') return -1;
      if (b.type === 'GENESIS' && a.type !== 'GENESIS') return 1;
      if (a.seq !== b.seq) return a.seq - b.seq;
      if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
      return String(a.opId).localeCompare(String(b.opId));
    });

    const ledger = new CharterLedger();
    for (const entry of ordered) {
      ledger.applyEntry(entry);
    }
    return ledger;
  }

  _verifyEntrySignatures(entry) {
    const opBody = {
      opId: entry.opId,
      seq: entry.seq,
      timestamp: entry.timestamp,
      type: entry.type,
      payload: entry.payload
    };

    const validSigs = [];
    const seenSigners = new Set();

    for (const sig of entry.signatures) {
      if (!sig || typeof sig.stewardId !== 'string' || typeof sig.stewardPub !== 'string' || typeof sig.signature !== 'string') {
        throw new CharterInvariantError('Malformed signature entry on charter operation');
      }
      if (!verifyDomain(CHARTER_OP_DOMAIN, opBody, sig.signature, sig.stewardPub)) {
        throw new CharterInvariantError(`Invalid Ed25519 signature from "${sig.stewardId}" on operation ${entry.opId}`);
      }
      if (!seenSigners.has(sig.stewardId)) {
        seenSigners.add(sig.stewardId);
        validSigs.push(sig);
      }
    }
    return validSigs;
  }

  _activeStewardSigners(validSigs) {
    const active = new Set();
    for (const sig of validSigs) {
      const expectedPub = this._stewards.get(sig.stewardId);
      if (expectedPub && expectedPub === sig.stewardPub) {
        active.add(sig.stewardId);
      }
    }
    return active;
  }

  applyEntry(entry) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.opId !== 'string' ||
      !Number.isInteger(entry.seq) ||
      typeof entry.timestamp !== 'number' ||
      typeof entry.type !== 'string' ||
      !entry.payload ||
      typeof entry.payload !== 'object' ||
      !Array.isArray(entry.signatures)
    ) {
      throw new CharterInvariantError('Malformed charter ledger entry');
    }

    const existingDigest = this._appliedOps.get(entry.opId);
    const entryDigest = sha256Hex({
      opId: entry.opId,
      seq: entry.seq,
      timestamp: entry.timestamp,
      type: entry.type,
      payload: entry.payload
    });
    if (existingDigest) {
      if (existingDigest !== entryDigest) {
        throw new CharterInvariantError(`Conflicting duplicate opId "${entry.opId}"`);
      }
      return this;
    }

    const validSigs = this._verifyEntrySignatures(entry);
    const { type, payload } = entry;

    if (type === 'GENESIS') {
      if (this._initialized) {
        throw new CharterInvariantError('GENESIS has already been applied to this ledger');
      }
      if (
        typeof payload.commonwealthName !== 'string' ||
        payload.commonwealthName.trim().length === 0 ||
        !payload.stewards ||
        typeof payload.stewards !== 'object' ||
        Array.isArray(payload.stewards)
      ) {
        throw new CharterInvariantError('GENESIS requires commonwealthName and stewards map');
      }
      const stewardEntries = Object.entries(payload.stewards);
      if (stewardEntries.length === 0) {
        throw new CharterInvariantError('GENESIS requires at least one steward');
      }
      for (const [sid, pub] of stewardEntries) {
        if (!sid || typeof pub !== 'string' || pub.length !== 64) {
          throw new CharterInvariantError(`Invalid genesis steward key for "${sid}"`);
        }
        toExactBuffer(pub, 32, `stewards[${sid}]`);
      }
      const threshold = payload.threshold;
      if (!Number.isInteger(threshold) || threshold < 1 || threshold > stewardEntries.length) {
        throw new CharterInvariantError('GENESIS threshold must satisfy 1 <= threshold <= stewards.length');
      }

      const genesisSigners = new Set();
      for (const sig of validSigs) {
        if (payload.stewards[sig.stewardId] === sig.stewardPub) {
          genesisSigners.add(sig.stewardId);
        }
      }
      if (genesisSigners.size < threshold) {
        throw new GovernanceThresholdError(
          `GENESIS requires at least ${threshold} genesis steward signatures (got ${genesisSigners.size})`
        );
      }

      this._commonwealthName = payload.commonwealthName.trim();
      this._threshold = threshold;
      this._stewards = new Map(stewardEntries);
      this._charterPub = payload.charterPub || sha256Hex(payload.stewards);
      this._initialized = true;
    } else {
      if (!this._initialized) {
        throw new CharterInvariantError('Charter ledger is not initialized; GENESIS must be applied first');
      }
      const activeSigners = this._activeStewardSigners(validSigs);

      switch (type) {
        case 'ADMIT_MEMBER': {
          if (
            typeof payload.memberId !== 'string' ||
            payload.memberId.trim().length === 0 ||
            typeof payload.ed25519Pub !== 'string' ||
            typeof payload.x25519Pub !== 'string'
          ) {
            throw new CharterInvariantError('ADMIT_MEMBER requires memberId, ed25519Pub and x25519Pub');
          }
          toExactBuffer(payload.ed25519Pub, 32, 'ed25519Pub');
          toExactBuffer(payload.x25519Pub, 32, 'x25519Pub');

          if (this._members.has(payload.memberId)) {
            throw new CharterInvariantError(`Member "${payload.memberId}" already exists`);
          }

          if (payload.inviteCode) {
            if (activeSigners.size < 1) {
              throw new GovernanceThresholdError(
                'Invite-backed ADMIT_MEMBER requires attestation by at least 1 active steward'
              );
            }
            const decoded = decodeAndVerifyInvite(payload.inviteCode, {
              trustedStewardPubs: this.getActiveStewards(),
              usedNonces: this._usedInviteNonces,
              now: entry.timestamp
            });
            if (decoded.charterPub !== this._charterPub) {
              throw new CharterInvariantError('Invite charterPub does not match ledger charterPub');
            }
            this._usedInviteNonces.add(decoded.nonce);
          } else if (activeSigners.size < this._threshold) {
            throw new GovernanceThresholdError(
              `ADMIT_MEMBER without inviteCode requires ${this._threshold} active steward signatures (got ${activeSigners.size})`
            );
          }

          const scopes = Array.isArray(payload.scopes) ? payload.scopes : [];
          this._members.set(payload.memberId, {
            memberId: payload.memberId,
            label: payload.label || payload.memberId,
            ed25519Pub: payload.ed25519Pub,
            x25519Pub: payload.x25519Pub,
            active: true,
            scopes: new Set(scopes),
            admittedAt: entry.timestamp,
            revocation: null
          });
          break;
        }

        case 'GRANT_SCOPE': {
          if (activeSigners.size < this._threshold) {
            throw new GovernanceThresholdError(
              `GRANT_SCOPE requires ${this._threshold} active steward signatures (got ${activeSigners.size})`
            );
          }
          const member = this._members.get(payload.memberId);
          if (!member || !member.active) {
            throw new CharterInvariantError(`Cannot grant scope to inactive or unknown member "${payload.memberId}"`);
          }
          const scopesToGrant = Array.isArray(payload.scopes) ? payload.scopes : [payload.scope];
          for (const sc of scopesToGrant) {
            if (typeof sc !== 'string' || sc.length === 0) {
              throw new CharterInvariantError('Scope must be a non-empty string');
            }
            member.scopes.add(sc);
          }
          break;
        }

        case 'REVOKE_SCOPE': {
          const member = this._members.get(payload.memberId);
          if (!member) {
            throw new CharterInvariantError(`Unknown member "${payload.memberId}"`);
          }
          const selfSigned = validSigs.some((sig) => sig.stewardPub === member.ed25519Pub);
          if (activeSigners.size < this._threshold && !selfSigned) {
            throw new GovernanceThresholdError(
              `REVOKE_SCOPE requires ${this._threshold} active steward signatures or member self-revocation`
            );
          }
          const scopesToRevoke = Array.isArray(payload.scopes) ? payload.scopes : [payload.scope];
          for (const sc of scopesToRevoke) {
            member.scopes.delete(sc);
          }
          break;
        }

        case 'REVOKE_MEMBERSHIP': {
          if (activeSigners.size < this._threshold) {
            throw new GovernanceThresholdError(
              `REVOKE_MEMBERSHIP requires ${this._threshold} active steward signatures (got ${activeSigners.size})`
            );
          }
          validateDueProcessPayload(payload, 'REVOKE_MEMBERSHIP');
          const member = this._members.get(payload.memberId);
          if (!member) {
            throw new CharterInvariantError(`Unknown member "${payload.memberId}"`);
          }
          member.active = false;
          member.scopes.clear();
          member.revocation = {
            ruleCitation: payload.ruleCitation,
            evidenceDigest: payload.evidenceDigest,
            appealWindowSeconds: payload.appealWindowSeconds,
            reasonSummary: payload.reasonSummary,
            revokedAt: entry.timestamp
          };
          break;
        }

        case 'REINSTATE_MEMBERSHIP': {
          if (activeSigners.size < this._threshold) {
            throw new GovernanceThresholdError(
              `REINSTATE_MEMBERSHIP requires ${this._threshold} active steward signatures (got ${activeSigners.size})`
            );
          }
          validateDueProcessPayload(payload, 'REINSTATE_MEMBERSHIP');
          const member = this._members.get(payload.memberId);
          if (!member) {
            throw new CharterInvariantError(`Unknown member "${payload.memberId}"`);
          }
          member.active = true;
          member.revocation = null;
          if (Array.isArray(payload.scopes)) {
            member.scopes = new Set(payload.scopes);
          }
          break;
        }

        case 'ROTATE_STEWARD': {
          if (activeSigners.size < this._threshold) {
            throw new GovernanceThresholdError(
              `ROTATE_STEWARD requires ${this._threshold} current active steward signatures (got ${activeSigners.size})`
            );
          }
          if (payload.removeStewardId) {
            if (!this._stewards.has(payload.removeStewardId)) {
              throw new CharterInvariantError(`Cannot remove unknown steward "${payload.removeStewardId}"`);
            }
            this._stewards.delete(payload.removeStewardId);
          }
          if (payload.addStewardId) {
            if (typeof payload.addStewardPub !== 'string' || payload.addStewardPub.length !== 64) {
              throw new CharterInvariantError('addStewardPub must be a 64-char Ed25519 hex public key');
            }
            toExactBuffer(payload.addStewardPub, 32, 'addStewardPub');
            if (this._stewards.has(payload.addStewardId)) {
              throw new CharterInvariantError(`Steward "${payload.addStewardId}" is already active`);
            }
            this._stewards.set(payload.addStewardId, payload.addStewardPub);
          }
          const nextThreshold = payload.newThreshold !== undefined ? payload.newThreshold : this._threshold;
          if (!Number.isInteger(nextThreshold) || nextThreshold < 1 || nextThreshold > this._stewards.size) {
            throw new CharterInvariantError(
              `Post-rotation threshold (${nextThreshold}) exceeds active steward count (${this._stewards.size})`
            );
          }
          this._threshold = nextThreshold;
          break;
        }

        case 'REGISTER_APP_MANIFEST': {
          const {
            appId,
            version,
            pearLink,
            bundleSha256,
            authorMemberId,
            requestedScopes,
            authorSignature
          } = payload;

          if (
            typeof appId !== 'string' ||
            appId.length === 0 ||
            typeof version !== 'string' ||
            version.length === 0 ||
            typeof pearLink !== 'string' ||
            pearLink.length === 0 ||
            typeof bundleSha256 !== 'string' ||
            typeof authorMemberId !== 'string' ||
            !Array.isArray(requestedScopes) ||
            typeof authorSignature !== 'string'
          ) {
            throw new CharterInvariantError('Malformed REGISTER_APP_MANIFEST payload');
          }

          const author = this._members.get(authorMemberId);
          if (!author || !author.active || !author.scopes.has('publishing:write')) {
            throw new CharterInvariantError(
              `Author "${authorMemberId}" must be an active member holding "publishing:write" scope`
            );
          }

          const manifestSignable = {
            appId,
            version,
            pearLink,
            bundleSha256,
            authorMemberId,
            requestedScopes
          };
          if (!verifyDomain(APP_MANIFEST_DOMAIN, manifestSignable, authorSignature, author.ed25519Pub)) {
            throw new CharterInvariantError('Invalid authorSignature on app manifest');
          }

          const manifestKey = `${appId}@${version}`;
          this._appManifests.set(manifestKey, {
            ...manifestSignable,
            authorSignature,
            registeredAt: entry.timestamp
          });
          break;
        }

        default:
          throw new CharterInvariantError(`Unsupported charter operation type: "${type}"`);
      }
    }

    this._appliedOps.set(entry.opId, entryDigest);
    this._auditLog.push({
      opId: entry.opId,
      seq: entry.seq,
      timestamp: entry.timestamp,
      type: entry.type,
      payload: JSON.parse(canonicalJson(entry.payload)),
      signers: validSigs.map((s) => s.stewardId)
    });

    return this;
  }

  isActiveMember(memberId) {
    const member = this._members.get(memberId);
    return Boolean(member && member.active);
  }

  hasScope(memberId, scope) {
    const member = this._members.get(memberId);
    if (!member || !member.active) {
      return false;
    }
    return member.scopes.has('*') || member.scopes.has(scope);
  }

  getMember(memberId) {
    const member = this._members.get(memberId);
    if (!member) return null;
    return {
      ...member,
      scopes: [...member.scopes]
    };
  }

  getActiveStewards() {
    const out = {};
    for (const [sid, pub] of this._stewards.entries()) {
      out[sid] = pub;
    }
    return out;
  }

  getAppManifests() {
    return [...this._appManifests.values()].map((m) => ({
      ...m,
      requestedScopes: [...m.requestedScopes]
    }));
  }

  getAuditLog() {
    return this._auditLog.map((item) => ({ ...item, signers: [...item.signers] }));
  }

  snapshot() {
    const members = {};
    for (const [mid, m] of this._members.entries()) {
      members[mid] = {
        memberId: m.memberId,
        label: m.label,
        ed25519Pub: m.ed25519Pub,
        x25519Pub: m.x25519Pub,
        active: m.active,
        scopes: [...m.scopes],
        admittedAt: m.admittedAt,
        revocation: m.revocation
      };
    }

    return {
      initialized: this._initialized,
      commonwealthName: this._commonwealthName,
      charterPub: this._charterPub,
      threshold: this._threshold,
      stewards: this.getActiveStewards(),
      members,
      appManifests: this.getAppManifests(),
      usedInviteNonces: [...this._usedInviteNonces],
      auditLogLength: this._auditLog.length
    };
  }
}

class DueProcessLedger extends CharterLedger {}

module.exports = {
  CHARTER_OP_DOMAIN,
  APP_MANIFEST_DOMAIN,
  CharterInvariantError,
  GovernanceThresholdError,
  createSignedCharterOp,
  CharterLedger,
  DueProcessLedger
};
