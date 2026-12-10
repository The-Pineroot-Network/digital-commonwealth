'use strict';

const crypto = require('node:crypto');
const {
  APP_MANIFEST_DOMAIN,
  CharterLedger,
  createSignedCharterOp,
  publicIdentityView,
  derivePersona,
  signWithPersona,
  exportPortableIdentityBundle,
  canonicalJson,
  sha256Hex,
  toExactBuffer,
  signDomain,
  verifyDomain,
  chacha20Poly1305Seal,
  chacha20Poly1305Open,
  sealCorrespondenceEnvelope,
  openCorrespondenceEnvelope
} = require('../charter');
const {
  OperatorMeshNode,
  createContactBundle,
  verifyContactBundle
} = require('../mesh');
const {
  FOUNDATION_SELECTED,
  FOUNDATION_STATUS,
  COMPANION_BRIDGES,
  CommonwealthSDKError,
  PermissionDeniedError,
  UserConsentRequiredError,
  NamespaceViolationError,
  SignatureVerificationError,
  DecryptionError,
  IdentityNotFoundError,
  FederationUnavailableError
} = require('./errors');

const SDK_PUBLISH_DOMAIN = 'cw:sdk-publish:v1';
const STORAGE_KEY_RE = /^[a-zA-Z0-9._:/-]+$/;
const FEED_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new CommonwealthSDKError(`${label} must be a non-empty string`, 'ERR_INVALID_REQUEST');
  }
  return value.trim();
}

function assertFeedKeyHex(feedKeyHex, label = 'feedKeyHex') {
  if (typeof feedKeyHex !== 'string' || !HEX_64_RE.test(feedKeyHex)) {
    throw new CommonwealthSDKError(`${label} must be a 64-character hex string`, 'ERR_INVALID_REQUEST');
  }
  return feedKeyHex.toLowerCase();
}

function sanitizeFeedSegment(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]/g, '_');
}

function validateStorageKey(key, appId) {
  if (typeof key !== 'string' || key.length === 0) {
    throw new NamespaceViolationError('Storage key must be a non-empty string');
  }
  if (key.startsWith('/') || key.startsWith('./') || key.includes('..') || !STORAGE_KEY_RE.test(key)) {
    throw new NamespaceViolationError(`Invalid storage key "${key}"`);
  }
  if (key.startsWith('cw:') || (key.startsWith('app:') && !key.startsWith(`app:${appId}:`))) {
    throw new NamespaceViolationError(`Cross-namespace storage key "${key}" forbidden for app "${appId}"`);
  }
  return key;
}

function validateFeedName(feedName) {
  if (
    typeof feedName !== 'string' ||
    feedName.length === 0 ||
    feedName.includes('..') ||
    !FEED_SEGMENT_RE.test(feedName)
  ) {
    throw new NamespaceViolationError(`Invalid feedName "${feedName}"`);
  }
  return feedName;
}

function validateScopeForApp(scope, appId) {
  if (typeof scope !== 'string' || scope.trim().length === 0) {
    throw new CommonwealthSDKError('Scope must be a non-empty string', 'ERR_INVALID_REQUEST');
  }
  const normalized = scope.trim();
  const parts = normalized.split(':');
  if (parts.length >= 3 && parts[2] !== appId) {
    throw new NamespaceViolationError(
      `Cross-app scope "${normalized}" cannot be granted to app "${appId}"`
    );
  }
  return normalized;
}

function cloneJson(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  return JSON.parse(JSON.stringify(value));
}

function encodeBundleFileContent(content) {
  if (Buffer.isBuffer(content)) {
    return { encoding: 'base64', data: content.toString('base64') };
  }
  if (content instanceof Uint8Array) {
    return { encoding: 'base64', data: Buffer.from(content).toString('base64') };
  }
  if (typeof content === 'string') {
    return content;
  }
  throw new CommonwealthSDKError('App bundle file contents must be strings or Buffers', 'ERR_INVALID_REQUEST');
}

function decodeBundleFileBytes(entry) {
  if (typeof entry === 'string') {
    return Buffer.from(entry, 'utf8');
  }
  if (entry && typeof entry === 'object' && entry.encoding === 'base64' && typeof entry.data === 'string') {
    return Buffer.from(entry.data, 'base64');
  }
  throw new SignatureVerificationError('Malformed file entry in app bundle');
}

async function waitForCoreUpdate(core, timeoutMs) {
  if (!core || core.closed) return false;
  let timer = null;
  try {
    const updated = await Promise.race([
      core.update({ wait: true }).catch(() => false),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      })
    ]);
    return Boolean(updated);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Resolves half-open `[sliceStart, sliceEnd)` bounds over `[0, length)`.
 * When `tail` is positive, slices the last `tail` blocks; otherwise clamps `[start, end)`.
 */
function resolveCoreSliceRange(length, { start = 0, end = null, tail = null } = {}) {
  if (Number.isInteger(tail) && tail > 0) {
    return {
      sliceStart: Math.max(0, length - tail),
      sliceEnd: length
    };
  }
  const sliceStart = Number.isInteger(start) && start > 0 ? Math.min(start, length) : 0;
  const sliceEnd = Number.isInteger(end) && end >= sliceStart ? Math.min(end, length) : length;
  return { sliceStart, sliceEnd };
}

async function readAllCoreBlocks(core, { minBlocks = 0, timeoutMs = 8000, start = 0, end = null, tail = null } = {}) {
  if (!core || core.closed) {
    throw new FederationUnavailableError('Target Hypercore is closed or unavailable');
  }

  const deadline = Date.now() + timeoutMs;
  await core.update({ wait: false }).catch(() => {});

  if (core.length < minBlocks) {
    while (core.length < minBlocks && Date.now() < deadline && !core.closed) {
      const remaining = Math.max(50, deadline - Date.now());
      const changed = await waitForCoreUpdate(core, remaining);
      if (!changed && core.length < minBlocks) {
        break;
      }
    }
    if (core.length < minBlocks) {
      throw new FederationUnavailableError(
        `Feed unavailable: expected at least ${minBlocks} block(s), got ${core.length}`
      );
    }
  } else if (core.length === 0) {
    const waitBudget = Math.min(timeoutMs, 4000);
    await waitForCoreUpdate(core, waitBudget);
  }

  const { sliceStart, sliceEnd } = resolveCoreSliceRange(core.length, { start, end, tail });
  const range =
    sliceEnd > sliceStart && typeof core.download === 'function'
      ? core.download({ start: sliceStart, end: sliceEnd })
      : null;

  const blocks = [];
  try {
    for (let i = sliceStart; i < sliceEnd; i++) {
      const remaining = Math.max(100, deadline - Date.now());
      const block = await core.get(i, { wait: true, timeout: remaining }).catch(() => null);
      if (block === null || block === undefined) {
        throw new FederationUnavailableError(`Block ${i} unavailable within ${timeoutMs}ms`);
      }
      blocks.push(block);
    }
  } finally {
    if (range && typeof range.destroy === 'function') {
      range.destroy();
    }
  }
  return blocks;
}

class CommonwealthRuntime {
  constructor({ nodeId, storageDir, bootstrap, meshNode = null, charterLedger = null } = {}) {
    if (meshNode) {
      this._meshNode = meshNode;
      this._ownsMeshNode = false;
      this.nodeId = nodeId || meshNode.nodeId;
      this.storageDir = storageDir || meshNode.storageDir;
    } else {
      this._meshNode = new OperatorMeshNode({ nodeId, storageDir, bootstrap });
      this._ownsMeshNode = true;
      this.nodeId = this._meshNode.nodeId;
      this.storageDir = this._meshNode.storageDir;
    }

    this.charterLedger = charterLedger || new CharterLedger();
    this._started = Boolean(this._meshNode.started);
    this._closed = false;
    this._charterFeedKeyHex = null;
    this._appDirectoryFeedKeyHex = null;
    this._appendedCharterOpIds = new Set();
    this._localMembers = new Map();
    this._knownMembers = new Map();
    this._authorizations = new Map();
    this._eventListeners = new Map();
    this._storageState = new Map();
  }

  _assertStarted() {
    if (this._closed) {
      throw new CommonwealthSDKError(`CommonwealthRuntime ${this.nodeId} is closed`, 'ERR_INVALID_REQUEST');
    }
    if (!this._started || !this._meshNode.started) {
      throw new CommonwealthSDKError(
        `CommonwealthRuntime ${this.nodeId} must be started first`,
        'ERR_INVALID_REQUEST'
      );
    }
  }

  async start() {
    if (this._closed) {
      throw new CommonwealthSDKError(`CommonwealthRuntime ${this.nodeId} is closed`, 'ERR_INVALID_REQUEST');
    }
    if (!this._meshNode.started) {
      await this._meshNode.start();
    }
    this._started = true;
    return this;
  }

  async close() {
    if (this._closed) return;
    this._closed = true;
    this._started = false;
    this._eventListeners.clear();
    this._storageState.clear();
    await this._meshNode.close();
  }

  async applyCharterOp(entry) {
    this._assertStarted();
    this.charterLedger.applyEntry(entry);

    const core = await this._meshNode.openLocalFeed('charter', { valueEncoding: 'json' });
    this._charterFeedKeyHex = core.key.toString('hex');

    if (this._appendedCharterOpIds.size === 0 && core.length > 0) {
      for (let i = 0; i < core.length; i++) {
        const existing = await core.get(i);
        if (existing && existing.opId) {
          this._appendedCharterOpIds.add(existing.opId);
        }
      }
    }

    let seq = core.length - 1;
    if (!this._appendedCharterOpIds.has(entry.opId)) {
      seq = core.length;
      await core.append(entry);
      this._appendedCharterOpIds.add(entry.opId);
    }

    if (entry.type === 'ADMIT_MEMBER' && entry.payload && entry.payload.memberId) {
      if (!this._knownMembers.has(entry.payload.memberId)) {
        this._knownMembers.set(entry.payload.memberId, {
          id: entry.payload.memberId,
          label: entry.payload.label || entry.payload.memberId,
          ed25519Pub: entry.payload.ed25519Pub,
          x25519Pub: entry.payload.x25519Pub,
          devices: []
        });
      }
    }

    return {
      opId: entry.opId,
      charterFeedKeyHex: this._charterFeedKeyHex,
      seq
    };
  }

  async syncCharterFromFeed(remoteCharterFeedKeyHex, { minBlocks = 0, timeoutMs = 8000 } = {}) {
    this._assertStarted();
    const normalized = assertFeedKeyHex(remoteCharterFeedKeyHex, 'remoteCharterFeedKeyHex');
    const replica = await this._meshNode.openRemoteReplica(
      normalized,
      `charter-${normalized.slice(0, 12)}`,
      { valueEncoding: 'json' }
    );

    const entries = await readAllCoreBlocks(replica, { minBlocks, timeoutMs });
    const unseen = entries
      .filter((entry) => entry && entry.opId && !this.charterLedger._appliedOps.has(entry.opId))
      .sort((a, b) => {
        if (a.type === 'GENESIS' && b.type !== 'GENESIS') return -1;
        if (b.type === 'GENESIS' && a.type !== 'GENESIS') return 1;
        if (a.seq !== b.seq) return a.seq - b.seq;
        if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
        return String(a.opId).localeCompare(String(b.opId));
      });

    let appliedCount = 0;
    for (const entry of unseen) {
      this.charterLedger.applyEntry(entry);
      appliedCount += 1;
      if (entry.type === 'ADMIT_MEMBER' && entry.payload && entry.payload.memberId) {
        if (!this._knownMembers.has(entry.payload.memberId)) {
          this._knownMembers.set(entry.payload.memberId, {
            id: entry.payload.memberId,
            label: entry.payload.label || entry.payload.memberId,
            ed25519Pub: entry.payload.ed25519Pub,
            x25519Pub: entry.payload.x25519Pub,
            devices: []
          });
        }
      }
    }

    if (!this._charterFeedKeyHex) {
      this._charterFeedKeyHex = normalized;
    }

    return {
      charterFeedKeyHex: normalized,
      totalEntries: entries.length,
      appliedCount
    };
  }

  registerLocalMember(identity) {
    if (
      !identity ||
      typeof identity !== 'object' ||
      !identity.id ||
      !identity.ed25519Pub ||
      !identity.ed25519SeedHex ||
      !identity.x25519Pub ||
      !identity.x25519Priv ||
      !identity.masterSeedHex
    ) {
      throw new CommonwealthSDKError(
        'registerLocalMember requires a full member identity from createMemberIdentity',
        'ERR_INVALID_REQUEST'
      );
    }
    this._localMembers.set(identity.id, identity);
    const pubView = publicIdentityView(identity);
    this._knownMembers.set(identity.id, pubView);
    return pubView;
  }

  registerKnownMember(publicView) {
    if (
      !publicView ||
      typeof publicView !== 'object' ||
      !publicView.id ||
      !publicView.ed25519Pub ||
      !publicView.x25519Pub
    ) {
      throw new CommonwealthSDKError(
        'registerKnownMember requires a member public view with id, ed25519Pub and x25519Pub',
        'ERR_INVALID_REQUEST'
      );
    }
    const sanitized = publicIdentityView(publicView);
    this._knownMembers.set(sanitized.id, sanitized);
    return sanitized;
  }

  _resolveMemberPublic(targetMemberId) {
    const local = this._localMembers.get(targetMemberId);
    if (local) return publicIdentityView(local);

    const known = this._knownMembers.get(targetMemberId);
    if (known) return publicIdentityView(known);

    const ledgerMember = this.charterLedger.getMember(targetMemberId);
    if (ledgerMember) {
      return {
        id: ledgerMember.memberId,
        label: ledgerMember.label || ledgerMember.memberId,
        ed25519Pub: ledgerMember.ed25519Pub,
        x25519Pub: ledgerMember.x25519Pub,
        devices: []
      };
    }

    throw new IdentityNotFoundError(`Member "${targetMemberId}" not found`);
  }

  authorizeApp({
    memberId,
    appId,
    scopes,
    approvedByUser = false,
    ttlSeconds = 86400,
    now = Math.floor(Date.now() / 1000)
  }) {
    const mid = assertNonEmptyString(memberId, 'memberId');
    const aid = assertNonEmptyString(appId, 'appId');

    if (approvedByUser !== true) {
      throw new UserConsentRequiredError(
        `App "${aid}" requires explicit user approval (approvedByUser: true) for member "${mid}"`
      );
    }
    if (!Array.isArray(scopes) || scopes.length === 0) {
      throw new CommonwealthSDKError('scopes must be a non-empty array of scope strings', 'ERR_INVALID_REQUEST');
    }
    if (typeof ttlSeconds !== 'number' || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
      throw new CommonwealthSDKError('ttlSeconds must be a positive number', 'ERR_INVALID_REQUEST');
    }

    const validatedScopes = scopes.map((sc) => validateScopeForApp(sc, aid));
    const key = `${mid}\0${aid}`;
    const existing = this._authorizations.get(key);
    const activeSet = existing && now < existing.expiresAt ? new Set(existing.scopes) : new Set();

    for (const sc of validatedScopes) {
      activeSet.add(sc);
    }

    const expiresAt = now + ttlSeconds;
    this._authorizations.set(key, {
      scopes: activeSet,
      grantedAt: now,
      expiresAt
    });

    return {
      memberId: mid,
      appId: aid,
      scopes: [...activeSet].sort(),
      grantedAt: now,
      expiresAt
    };
  }

  revokeAppScopes({ memberId, appId, scopes = null }) {
    const mid = assertNonEmptyString(memberId, 'memberId');
    const aid = assertNonEmptyString(appId, 'appId');
    const key = `${mid}\0${aid}`;
    const existing = this._authorizations.get(key);

    if (!existing) {
      return { memberId: mid, appId: aid, remainingScopes: [] };
    }

    if (scopes === null || scopes === undefined) {
      this._authorizations.delete(key);
    } else {
      const list = Array.isArray(scopes) ? scopes : [scopes];
      for (const sc of list) {
        existing.scopes.delete(sc);
      }
      if (existing.scopes.size === 0) {
        this._authorizations.delete(key);
      }
    }

    if (!this._hasAppScope(mid, aid, 'event:subscribe')) {
      this._pruneEventListenersForMemberApp(mid, aid);
    }

    return {
      memberId: mid,
      appId: aid,
      remainingScopes: this._listAppScopes(mid, aid)
    };
  }

  _pruneEventListenersForMemberApp(memberId, appId) {
    const prefix = `${appId}\0`;
    for (const [topicKey, listeners] of this._eventListeners.entries()) {
      if (!topicKey.startsWith(prefix)) continue;
      for (const sub of [...listeners]) {
        if (sub.memberId === memberId) {
          listeners.delete(sub);
        }
      }
      if (listeners.size === 0) {
        this._eventListeners.delete(topicKey);
      }
    }
  }

  _listAppScopes(memberId, appId, now = Math.floor(Date.now() / 1000)) {
    const record = this._authorizations.get(`${memberId}\0${appId}`);
    if (!record || now >= record.expiresAt) {
      return [];
    }
    return [...record.scopes].sort();
  }

  _hasAppScope(memberId, appId, scope, now = Math.floor(Date.now() / 1000)) {
    if (typeof scope !== 'string' || scope.length === 0) {
      return false;
    }
    const record = this._authorizations.get(`${memberId}\0${appId}`);
    if (!record || now >= record.expiresAt) {
      return false;
    }

    const parts = scope.split(':');
    if (parts.length >= 3) {
      if (parts[2] !== appId) {
        return false;
      }
      const generic = `${parts[0]}:${parts[1]}`;
      return (
        record.scopes.has(scope) ||
        record.scopes.has(generic) ||
        record.scopes.has('*')
      );
    }

    if (parts.length === 2) {
      const appSpecific = `${scope}:${appId}`;
      return (
        record.scopes.has(scope) ||
        record.scopes.has(appSpecific) ||
        record.scopes.has('*')
      );
    }

    return record.scopes.has(scope) || record.scopes.has('*');
  }

  _requireAppScope(memberId, appId, acceptedScopes) {
    const list = Array.isArray(acceptedScopes) ? acceptedScopes : [acceptedScopes];
    for (const sc of list) {
      if (this._hasAppScope(memberId, appId, sc)) {
        return sc;
      }
    }
    throw new PermissionDeniedError(
      `App "${appId}" for member "${memberId}" lacks required scope (${list.join(' or ')})`
    );
  }

  _assertActiveCharterMember(memberId) {
    if (!this.charterLedger._initialized) {
      return null;
    }
    const member = this.charterLedger.getMember(memberId);
    if (!member || !member.active) {
      throw new PermissionDeniedError(
        `Member "${memberId}" does not hold active charter membership`,
        'ERR_MEMBERSHIP_REVOKED'
      );
    }
    return member;
  }

  _isCharterPublishingRevoked(memberId, charterMember) {
    if (!charterMember) return false;
    if (charterMember.scopes.length > 0) {
      return !this.charterLedger.hasScope(memberId, 'publishing:write');
    }
    let sawScopeControl = false;
    let hasPublishScope = false;
    for (const op of this.charterLedger.getAuditLog()) {
      if (op.payload && op.payload.memberId === memberId) {
        if (op.type === 'GRANT_SCOPE') {
          const granted = Array.isArray(op.payload.scopes) ? op.payload.scopes : [op.payload.scope];
          if (granted.includes('publishing:write') || granted.includes('*')) {
            sawScopeControl = true;
            hasPublishScope = true;
          }
        } else if (op.type === 'REVOKE_SCOPE') {
          const revoked = Array.isArray(op.payload.scopes) ? op.payload.scopes : [op.payload.scope];
          if (revoked.includes('publishing:write') || revoked.includes('*')) {
            sawScopeControl = true;
            hasPublishScope = false;
          }
        }
      }
    }
    return sawScopeControl && !hasPublishScope;
  }

  _deriveStorageKey(member, appId) {
    const masterBuf = toExactBuffer(member.masterSeedHex, 32, 'masterSeedHex');
    const info = Buffer.from(`cw:sdk:storage:v1|${member.id}|${appId}`, 'utf8');
    return Buffer.from(crypto.hkdfSync('sha256', masterBuf, Buffer.alloc(0), info, 32));
  }

  async _getOrLoadStorageState(member, appId) {
    const nsKey = `${member.id}\0${appId}`;
    let state = this._storageState.get(nsKey);
    if (state && state.loaded && !state.core.closed) {
      return state;
    }

    const feedSuffix = sha256Hex(nsKey).slice(0, 12);
    const feedName = `sdk-storage-${sanitizeFeedSegment(member.id)}-${sanitizeFeedSegment(appId)}-${feedSuffix}`;
    const core = await this._meshNode.openLocalFeed(feedName, { valueEncoding: 'json' });
    const symKey = this._deriveStorageKey(member, appId);
    const aad = Buffer.from(`cw:sdk:storage:v1|${member.id}|${appId}`, 'utf8');
    const entries = new Map();

    for (let i = 0; i < core.length; i++) {
      const record = await core.get(i);
      if (!record || typeof record.nonceHex !== 'string' || typeof record.ciphertextHex !== 'string') {
        throw new DecryptionError(`Corrupted encrypted storage record at seq ${i}`);
      }
      let plaintextBuf;
      try {
        const nonce = toExactBuffer(record.nonceHex, 12, 'nonceHex');
        const sealed = toExactBuffer(record.ciphertextHex, null, 'ciphertextHex');
        plaintextBuf = chacha20Poly1305Open(symKey, nonce, sealed, aad);
      } catch (err) {
        throw new DecryptionError(`Failed to decrypt storage block ${i}: ${err.message}`);
      }
      const opRecord = JSON.parse(plaintextBuf.toString('utf8'));
      if (opRecord.op === 'put') {
        entries.set(opRecord.key, opRecord.value);
      } else if (opRecord.op === 'del') {
        entries.delete(opRecord.key);
      }
    }

    state = { core, symKey, aad, entries, loaded: true };
    this._storageState.set(nsKey, state);
    return state;
  }

  _verifyAppBundleCore(bundlePackage) {
    if (
      !bundlePackage ||
      typeof bundlePackage !== 'object' ||
      !bundlePackage.manifest ||
      typeof bundlePackage.manifest !== 'object' ||
      !bundlePackage.files ||
      typeof bundlePackage.files !== 'object' ||
      typeof bundlePackage.manifestSignature !== 'string'
    ) {
      throw new SignatureVerificationError('Malformed app bundle package');
    }

    const { manifest, files, manifestSignature, authorSignature } = bundlePackage;
    if (
      typeof manifest.targetAppId !== 'string' ||
      typeof manifest.version !== 'string' ||
      typeof manifest.pearLink !== 'string' ||
      typeof manifest.authorMemberId !== 'string' ||
      typeof manifest.authorPub !== 'string' ||
      !Array.isArray(manifest.requestedScopes) ||
      !manifest.filesSha256 ||
      typeof manifest.filesSha256 !== 'object' ||
      typeof manifest.bundleSha256 !== 'string'
    ) {
      throw new SignatureVerificationError('Malformed app manifest in bundle package');
    }

    try {
      const known = this._resolveMemberPublic(manifest.authorMemberId);
      if (known.ed25519Pub !== manifest.authorPub) {
        throw new SignatureVerificationError('App bundle authorPub does not match registered member key');
      }
    } catch (err) {
      if (err instanceof SignatureVerificationError) throw err;
    }

    if (!verifyDomain(APP_MANIFEST_DOMAIN, manifest, manifestSignature, manifest.authorPub)) {
      throw new SignatureVerificationError('Invalid Ed25519 manifestSignature on app bundle');
    }

    if (typeof authorSignature === 'string') {
      const ledgerSignable = {
        appId: manifest.targetAppId,
        version: manifest.version,
        pearLink: manifest.pearLink,
        bundleSha256: manifest.bundleSha256,
        authorMemberId: manifest.authorMemberId,
        requestedScopes: manifest.requestedScopes
      };
      if (!verifyDomain(APP_MANIFEST_DOMAIN, ledgerSignable, authorSignature, manifest.authorPub)) {
        throw new SignatureVerificationError('Invalid Ed25519 authorSignature on app bundle');
      }
    }

    const manifestFiles = Object.keys(manifest.filesSha256).sort();
    const packageFiles = Object.keys(files).sort();
    if (
      manifestFiles.length === 0 ||
      manifestFiles.length !== packageFiles.length ||
      manifestFiles.some((name, idx) => name !== packageFiles[idx])
    ) {
      throw new SignatureVerificationError('App bundle file list does not match manifest');
    }

    for (const fname of manifestFiles) {
      const fileBytes = decodeBundleFileBytes(files[fname]);
      const actualHash = sha256Hex(fileBytes);
      if (actualHash !== manifest.filesSha256[fname]) {
        throw new SignatureVerificationError(`File SHA-256 mismatch for "${fname}"`);
      }
    }

    const expectedBundleHash = sha256Hex(manifest.filesSha256);
    if (expectedBundleHash !== manifest.bundleSha256) {
      throw new SignatureVerificationError('App bundle bundleSha256 digest mismatch');
    }

    return { valid: true, manifest: cloneJson(manifest) };
  }

  getAppContext(memberId, appId) {
    const mid = assertNonEmptyString(memberId, 'memberId');
    const aid = assertNonEmptyString(appId, 'appId');
    const runtime = this;

    if (!runtime._localMembers.has(mid)) {
      throw new IdentityNotFoundError(`Local member "${mid}" is not registered on this runtime`);
    }

    const getLocalMember = () => {
      const member = runtime._localMembers.get(mid);
      if (!member) {
        throw new IdentityNotFoundError(`Local member "${mid}" is not registered on this runtime`);
      }
      return member;
    };

    const identity = Object.freeze({
      getProfile() {
        runtime._requireAppScope(mid, aid, 'identity:read');
        return publicIdentityView(getLocalMember());
      },

      resolveMember(targetMemberId) {
        runtime._requireAppScope(mid, aid, 'identity:read');
        const targetId = assertNonEmptyString(targetMemberId, 'targetMemberId');
        return runtime._resolveMemberPublic(targetId);
      },

      signChallenge(domain, payload) {
        runtime._requireAppScope(mid, aid, 'identity:verify');
        const cleanDomain = assertNonEmptyString(domain, 'domain');
        const member = getLocalMember();
        return signDomain(`app:${aid}:${cleanDomain}`, payload, member.ed25519SeedHex);
      },

      verifySignature(targetMemberId, domain, payload, signature) {
        runtime._requireAppScope(mid, aid, 'identity:verify');
        const targetId = assertNonEmptyString(targetMemberId, 'targetMemberId');
        const cleanDomain = assertNonEmptyString(domain, 'domain');
        const targetPub = runtime._resolveMemberPublic(targetId);
        const sigHex = typeof signature === 'string' ? signature : signature && signature.signature;
        return verifyDomain(`app:${aid}:${cleanDomain}`, payload, sigHex, targetPub.ed25519Pub);
      },

      derivePersona(personaDomain, index = 0) {
        runtime._requireAppScope(mid, aid, 'identity:persona');
        const member = getLocalMember();
        const persona = derivePersona(member.masterSeedHex, personaDomain, index);
        return Object.freeze({
          personaId: persona.personaId,
          domain: persona.domain,
          index: persona.index,
          ed25519Pub: persona.ed25519Pub,
          sign(payload) {
            runtime._requireAppScope(mid, aid, 'identity:persona');
            return signWithPersona(persona, payload);
          }
        });
      },

      exportPortableIdentity(passphrase, options = {}) {
        runtime._requireAppScope(mid, aid, 'identity:export');
        if (!options || options.approvedByUser !== true) {
          throw new UserConsentRequiredError(
            'exportPortableIdentity requires explicit { approvedByUser: true }'
          );
        }
        return exportPortableIdentityBundle(getLocalMember(), passphrase);
      }
    });

    const authorization = Object.freeze({
      requestPermissions(scopes, { approvedByUser = false, ttlSeconds = 86400 } = {}) {
        return runtime.authorizeApp({
          memberId: mid,
          appId: aid,
          scopes,
          approvedByUser,
          ttlSeconds
        });
      },

      hasScope(scope) {
        return runtime._hasAppScope(mid, aid, scope);
      },

      listGrantedScopes() {
        return runtime._listAppScopes(mid, aid);
      },

      revokePermissions(scopes = null) {
        return runtime.revokeAppScopes({ memberId: mid, appId: aid, scopes });
      }
    });

    const storage = Object.freeze({
      async put(key, value) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, ['storage:write', `storage:write:${aid}`]);
        validateStorageKey(key, aid);
        if (value === undefined) {
          throw new CommonwealthSDKError('Storage value cannot be undefined', 'ERR_INVALID_REQUEST');
        }

        const state = await runtime._getOrLoadStorageState(getLocalMember(), aid);
        const opRecord = {
          op: 'put',
          key,
          value: cloneJson(value),
          updatedAt: Math.floor(Date.now() / 1000)
        };
        const nonce = crypto.randomBytes(12);
        const plaintext = Buffer.from(canonicalJson(opRecord), 'utf8');
        const sealed = chacha20Poly1305Seal(state.symKey, nonce, plaintext, state.aad);
        const seq = state.core.length;
        await state.core.append({
          v: 1,
          nonceHex: nonce.toString('hex'),
          ciphertextHex: sealed.toString('hex')
        });
        state.entries.set(key, cloneJson(opRecord.value));

        return {
          key,
          seq,
          feedKeyHex: state.core.key.toString('hex')
        };
      },

      async get(key) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, ['storage:read', `storage:read:${aid}`]);
        validateStorageKey(key, aid);

        const state = await runtime._getOrLoadStorageState(getLocalMember(), aid);
        if (!state.entries.has(key)) {
          return null;
        }
        return cloneJson(state.entries.get(key));
      },

      async delete(key) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, ['storage:write', `storage:write:${aid}`]);
        validateStorageKey(key, aid);

        const state = await runtime._getOrLoadStorageState(getLocalMember(), aid);
        const opRecord = {
          op: 'del',
          key,
          updatedAt: Math.floor(Date.now() / 1000)
        };
        const nonce = crypto.randomBytes(12);
        const plaintext = Buffer.from(canonicalJson(opRecord), 'utf8');
        const sealed = chacha20Poly1305Seal(state.symKey, nonce, plaintext, state.aad);
        const seq = state.core.length;
        await state.core.append({
          v: 1,
          nonceHex: nonce.toString('hex'),
          ciphertextHex: sealed.toString('hex')
        });
        state.entries.delete(key);

        return {
          key,
          deleted: true,
          seq
        };
      },

      async listKeys() {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, ['storage:read', `storage:read:${aid}`]);
        const state = await runtime._getOrLoadStorageState(getLocalMember(), aid);
        return [...state.entries.keys()].sort();
      },

      async exportNamespace() {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, [
          'storage:export',
          `storage:export:${aid}`,
          'storage:read',
          `storage:read:${aid}`
        ]);
        const state = await runtime._getOrLoadStorageState(getLocalMember(), aid);
        const entries = {};
        for (const key of [...state.entries.keys()].sort()) {
          entries[key] = cloneJson(state.entries.get(key));
        }
        const feedKeyHex = state.core.key.toString('hex');
        const exportedAt = Math.floor(Date.now() / 1000);
        const digestSha256 = sha256Hex({
          appId: aid,
          memberId: mid,
          feedKeyHex,
          entries
        });
        return {
          appId: aid,
          memberId: mid,
          exportedAt,
          entries,
          feedKeyHex,
          digestSha256
        };
      }
    });

    const communications = Object.freeze({
      async sendEncrypted({ recipientMemberId, topic = 'default', payload, context = 'sdk-comm' }) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, 'communications:send');
        runtime._assertActiveCharterMember(mid);

        const recipientId = assertNonEmptyString(recipientMemberId, 'recipientMemberId');
        const recipientPublic = runtime._resolveMemberPublic(recipientId);
        const sender = getLocalMember();
        const sentAt = Math.floor(Date.now() / 1000);

        const envelope = sealCorrespondenceEnvelope({
          sender,
          recipientPublic,
          plaintext: {
            appId: aid,
            topic: String(topic),
            payload: cloneJson(payload),
            sentAt
          },
          context: String(context)
        });

        const core = await runtime._meshNode.openLocalFeed(`comm-${sanitizeFeedSegment(mid)}`, {
          valueEncoding: 'json'
        });
        const seq = core.length;
        await core.append(envelope);

        return {
          envelopeId: sha256Hex(envelope).slice(0, 24),
          feedKeyHex: core.key.toString('hex'),
          seq,
          envelope
        };
      },

      async syncRemoteOutbox(senderFeedKeyHex, { minBlocks = 0, timeoutMs = 8000 } = {}) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, 'communications:receive');
        const normalized = assertFeedKeyHex(senderFeedKeyHex, 'senderFeedKeyHex');

        for (const localCore of runtime._meshNode.localFeeds.values()) {
          if (localCore.key.toString('hex') === normalized) {
            const entries = [];
            for (let i = 0; i < localCore.length; i++) {
              entries.push(await localCore.get(i));
            }
            return { feedKeyHex: normalized, count: entries.length, entries };
          }
        }

        const replica = await runtime._meshNode.openRemoteReplica(
          normalized,
          `comm-remote-${normalized.slice(0, 12)}`,
          { valueEncoding: 'json' }
        );
        const entries = await readAllCoreBlocks(replica, { minBlocks, timeoutMs });
        return {
          feedKeyHex: normalized,
          count: entries.length,
          entries
        };
      },

      async receiveEncrypted({ topic = null, senderFeedKeys = [], timeoutMs = 8000 } = {}) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, 'communications:receive');
        const recipient = getLocalMember();

        const candidateCores = new Map();
        if (Array.isArray(senderFeedKeys)) {
          for (const fk of senderFeedKeys) {
            const normalized = assertFeedKeyHex(fk, 'senderFeedKey');
            let matchedLocal = null;
            for (const localCore of runtime._meshNode.localFeeds.values()) {
              if (localCore.key.toString('hex') === normalized) {
                matchedLocal = localCore;
                break;
              }
            }
            if (matchedLocal) {
              candidateCores.set(normalized, { core: matchedLocal, isRemote: false });
            } else {
              const replica = await runtime._meshNode.openRemoteReplica(
                normalized,
                `comm-remote-${normalized.slice(0, 12)}`,
                { valueEncoding: 'json' }
              );
              candidateCores.set(normalized, { core: replica, isRemote: true });
            }
          }
        }

        for (const [alias, core] of runtime._meshNode.localFeeds.entries()) {
          if (alias.startsWith('comm-')) {
            const fk = core.key.toString('hex');
            if (!candidateCores.has(fk)) {
              candidateCores.set(fk, { core, isRemote: false });
            }
          }
        }
        for (const [alias, core] of runtime._meshNode.remoteReplicas.entries()) {
          if (alias.startsWith('comm-remote-')) {
            const fk = core.key.toString('hex');
            if (!candidateCores.has(fk)) {
              candidateCores.set(fk, { core, isRemote: true });
            }
          }
        }

        const messages = [];
        for (const [feedKeyHex, { core, isRemote }] of candidateCores.entries()) {
          const envelopes = isRemote
            ? await readAllCoreBlocks(core, { minBlocks: 0, timeoutMs })
            : await (async () => {
                const items = [];
                for (let i = 0; i < core.length; i++) {
                  items.push(await core.get(i));
                }
                return items;
              })();

          for (let seq = 0; seq < envelopes.length; seq++) {
            const envelope = envelopes[seq];
            if (!envelope || typeof envelope !== 'object' || !envelope.header) continue;
            if (envelope.header.recipientId !== mid) continue;

            let expectedSenderPub = null;
            try {
              expectedSenderPub = runtime._resolveMemberPublic(envelope.header.senderId).ed25519Pub;
            } catch {
              expectedSenderPub = null;
            }

            let opened;
            try {
              opened = openCorrespondenceEnvelope(envelope, recipient, expectedSenderPub);
            } catch (err) {
              if (/signature|mismatch/i.test(err.message)) {
                throw new SignatureVerificationError(err.message);
              }
              throw new DecryptionError(err.message);
            }

            const body = opened.plaintext;
            if (!body || typeof body !== 'object' || body.appId !== aid) {
              continue;
            }
            if (topic !== null && topic !== undefined && body.topic !== topic) {
              continue;
            }

            messages.push({
              envelopeId: sha256Hex(envelope).slice(0, 24),
              feedKeyHex,
              seq,
              senderId: opened.senderId,
              senderEd25519Pub: opened.senderEd25519Pub,
              context: opened.context,
              appId: body.appId,
              topic: body.topic,
              payload: body.payload,
              sentAt: body.sentAt
            });
          }
        }

        return messages;
      }
    });

    const publishing = Object.freeze({
      async publishEntry({ feedName, content, metadata = {} }) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, 'publishing:write');
        const charterMember = runtime._assertActiveCharterMember(mid);
        if (runtime._isCharterPublishingRevoked(mid, charterMember)) {
          throw new PermissionDeniedError(
            `Member "${mid}" charter "publishing:write" scope was revoked`,
            'ERR_SCOPE_DENIED'
          );
        }

        const cleanFeedName = validateFeedName(feedName);
        if (content === undefined) {
          throw new CommonwealthSDKError('content is required', 'ERR_INVALID_REQUEST');
        }

        const member = getLocalMember();
        const publishedAt = Math.floor(Date.now() / 1000);
        const signable = {
          appId: aid,
          authorId: mid,
          authorPub: member.ed25519Pub,
          feedName: cleanFeedName,
          content: cloneJson(content),
          contentSha256: sha256Hex(content),
          metadata: cloneJson(metadata || {}),
          publishedAt
        };
        const signature = signDomain(SDK_PUBLISH_DOMAIN, signable, member.ed25519SeedHex);
        const entry = { ...signable, signature };

        const localFeedId = `pub-${sanitizeFeedSegment(mid)}-${sanitizeFeedSegment(aid)}-${cleanFeedName}`;
        const core = await runtime._meshNode.openLocalFeed(localFeedId, { valueEncoding: 'json' });
        const seq = core.length;
        await core.append(entry);

        return {
          entry,
          feedKeyHex: core.key.toString('hex'),
          seq
        };
      },

      async fetchFeed({
        feedKeyHex = null,
        feedName = null,
        minBlocks = 0,
        timeoutMs = 8000,
        start = 0,
        end = null,
        tail = null
      } = {}) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, 'publishing:read');

        if (start !== null && start !== undefined && (!Number.isInteger(start) || start < 0)) {
          throw new CommonwealthSDKError('start must be a non-negative integer', 'ERR_INVALID_REQUEST');
        }
        if (end !== null && end !== undefined && (!Number.isInteger(end) || end < 0)) {
          throw new CommonwealthSDKError('end must be a non-negative integer', 'ERR_INVALID_REQUEST');
        }
        if (tail !== null && tail !== undefined && (!Number.isInteger(tail) || tail <= 0)) {
          throw new CommonwealthSDKError('tail must be a positive integer', 'ERR_INVALID_REQUEST');
        }

        let rawEntries = [];
        if (feedKeyHex) {
          const normalized = assertFeedKeyHex(feedKeyHex, 'feedKeyHex');
          let matchedLocal = null;
          for (const localCore of runtime._meshNode.localFeeds.values()) {
            if (localCore.key.toString('hex') === normalized) {
              matchedLocal = localCore;
              break;
            }
          }
          if (matchedLocal) {
            const { sliceStart, sliceEnd } = resolveCoreSliceRange(matchedLocal.length, { start, end, tail });
            for (let i = sliceStart; i < sliceEnd; i++) {
              rawEntries.push(await matchedLocal.get(i));
            }
          } else {
            const replica = await runtime._meshNode.openRemoteReplica(
              normalized,
              `pub-remote-${normalized.slice(0, 12)}`,
              { valueEncoding: 'json' }
            );
            rawEntries = await readAllCoreBlocks(replica, { minBlocks, timeoutMs, start, end, tail });
          }
        } else if (feedName) {
          const cleanFeedName = validateFeedName(feedName);
          const localFeedId = `pub-${sanitizeFeedSegment(mid)}-${sanitizeFeedSegment(aid)}-${cleanFeedName}`;
          const localCore = runtime._meshNode.localFeeds.get(localFeedId);
          if (!localCore) {
            return [];
          }
          const { sliceStart, sliceEnd } = resolveCoreSliceRange(localCore.length, { start, end, tail });
          for (let i = sliceStart; i < sliceEnd; i++) {
            rawEntries.push(await localCore.get(i));
          }
        } else {
          throw new CommonwealthSDKError('fetchFeed requires feedKeyHex or feedName', 'ERR_INVALID_REQUEST');
        }

        const verifiedEntries = [];
        for (const entry of rawEntries) {
          if (!entry || typeof entry !== 'object' || typeof entry.signature !== 'string') {
            throw new SignatureVerificationError('Malformed published entry');
          }
          if (sha256Hex(entry.content) !== entry.contentSha256) {
            throw new SignatureVerificationError('Published entry contentSha256 mismatch');
          }

          try {
            const knownAuthor = runtime._resolveMemberPublic(entry.authorId);
            if (knownAuthor.ed25519Pub !== entry.authorPub) {
              throw new SignatureVerificationError('Published entry authorPub mismatch');
            }
          } catch (err) {
            if (err instanceof SignatureVerificationError) throw err;
          }

          const signable = {
            appId: entry.appId,
            authorId: entry.authorId,
            authorPub: entry.authorPub,
            feedName: entry.feedName,
            content: entry.content,
            contentSha256: entry.contentSha256,
            metadata: entry.metadata,
            publishedAt: entry.publishedAt
          };
          if (!verifyDomain(SDK_PUBLISH_DOMAIN, signable, entry.signature, entry.authorPub)) {
            throw new SignatureVerificationError('Published entry Ed25519 signature invalid');
          }
          verifiedEntries.push(entry);
        }

        return verifiedEntries;
      }
    });

    const federation = Object.freeze({
      getMetadata() {
        runtime._requireAppScope(mid, aid, 'federation:read');
        return {
          foundationSelected: FOUNDATION_SELECTED,
          foundationStatus: FOUNDATION_STATUS,
          companionBridges: [...COMPANION_BRIDGES],
          nodeId: runtime.nodeId,
          charterFeedKeyHex: runtime._charterFeedKeyHex
        };
      },

      createContactBundle({
        commonwealthId = 'digital-commonwealth',
        charterPubHex = null,
        bootstrapEndpoints,
        blindRelayEndpoints = [],
        stewardFeeds = {},
        appDirectoryFeedKey = null,
        issuedAt = Math.floor(Date.now() / 1000)
      }) {
        runtime._requireAppScope(mid, aid, 'federation:read');
        const member = getLocalMember();
        return createContactBundle({
          commonwealthId,
          charterPubHex: charterPubHex || runtime.charterLedger._charterPub || member.ed25519Pub,
          bootstrapEndpoints,
          blindRelayEndpoints,
          stewardFeeds,
          appDirectoryFeedKey: appDirectoryFeedKey || runtime._appDirectoryFeedKeyHex || null,
          issuedAt,
          signerPrivDerHex: member.ed25519PrivDerHex,
          signerPubHex: member.ed25519Pub
        });
      },

      verifyContactBundle(bundle, expectedPubHex = null) {
        runtime._requireAppScope(mid, aid, 'federation:read');
        return verifyContactBundle(bundle, expectedPubHex);
      },

      async mirrorFeedOnOperator(
        operatorRuntimeOrMeshNode,
        feedKeyHex,
        { minBlocks = 0, timeoutMs = 8000 } = {}
      ) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, 'federation:sync');
        const normalized = assertFeedKeyHex(feedKeyHex, 'feedKeyHex');

        const operatorMesh =
          operatorRuntimeOrMeshNode && operatorRuntimeOrMeshNode._meshNode
            ? operatorRuntimeOrMeshNode._meshNode
            : operatorRuntimeOrMeshNode;
        if (!operatorMesh || typeof operatorMesh.registerBlindMirror !== 'function') {
          throw new FederationUnavailableError('Invalid operator node for blind mirroring');
        }

        const mirrorCore = await operatorMesh.registerBlindMirror(normalized);
        if (minBlocks > 0) {
          await operatorMesh.waitForFeedLength(mirrorCore, minBlocks, timeoutMs);
        } else {
          if (mirrorCore.length === 0) {
            await waitForCoreUpdate(mirrorCore, Math.min(timeoutMs, 1500));
          }
          const deadline = Date.now() + timeoutMs;
          for (let i = 0; i < mirrorCore.length; i++) {
            const remaining = Math.max(100, deadline - Date.now());
            await mirrorCore.get(i, { wait: true, timeout: remaining }).catch(() => null);
          }
        }

        return {
          feedKeyHex: normalized,
          length: mirrorCore.length
        };
      }
    });

    const event = Object.freeze({
      subscribe(topic, listener) {
        runtime._requireAppScope(mid, aid, 'event:subscribe');
        const cleanTopic = assertNonEmptyString(topic, 'topic');
        if (typeof listener !== 'function') {
          throw new CommonwealthSDKError('Event listener must be a function', 'ERR_INVALID_REQUEST');
        }

        const topicKey = `${aid}\0${cleanTopic}`;
        let set = runtime._eventListeners.get(topicKey);
        if (!set) {
          set = new Set();
          runtime._eventListeners.set(topicKey, set);
        }
        const subscription = { memberId: mid, listener };
        set.add(subscription);

        return () => {
          const current = runtime._eventListeners.get(topicKey);
          if (!current) return;
          current.delete(subscription);
          if (current.size === 0) {
            runtime._eventListeners.delete(topicKey);
          }
        };
      },

      emit(topic, data) {
        runtime._requireAppScope(mid, aid, 'event:emit');
        const cleanTopic = assertNonEmptyString(topic, 'topic');
        const topicKey = `${aid}\0${cleanTopic}`;
        const set = runtime._eventListeners.get(topicKey);
        if (!set || set.size === 0) {
          return 0;
        }

        const eventPayload = {
          appId: aid,
          emitterId: mid,
          topic: cleanTopic,
          data: cloneJson(data),
          timestamp: Math.floor(Date.now() / 1000)
        };

        let delivered = 0;
        for (const sub of [...set]) {
          if (!runtime._hasAppScope(sub.memberId, aid, 'event:subscribe')) {
            set.delete(sub);
            continue;
          }
          sub.listener(eventPayload);
          delivered += 1;
        }
        if (set.size === 0) {
          runtime._eventListeners.delete(topicKey);
        }
        return delivered;
      }
    });

    const applicationDiscovery = Object.freeze({
      async publishAppBundle({
        targetAppId,
        version,
        pearLink,
        files,
        requestedScopes = [],
        summary = ''
      }) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, 'application_discovery:publish');
        const charterMember = runtime._assertActiveCharterMember(mid);
        if (charterMember && !runtime.charterLedger.hasScope(mid, 'publishing:write')) {
          throw new PermissionDeniedError(
            `Member "${mid}" must hold active charter "publishing:write" scope to publish app bundles`
          );
        }

        const cleanTargetAppId = assertNonEmptyString(targetAppId, 'targetAppId');
        const cleanVersion = assertNonEmptyString(version, 'version');
        const cleanPearLink = assertNonEmptyString(pearLink, 'pearLink');
        if (!files || typeof files !== 'object' || Array.isArray(files) || Object.keys(files).length === 0) {
          throw new CommonwealthSDKError('files must be a non-empty map of filename -> content', 'ERR_INVALID_REQUEST');
        }
        if (!Array.isArray(requestedScopes)) {
          throw new CommonwealthSDKError('requestedScopes must be an array', 'ERR_INVALID_REQUEST');
        }

        const filesSha256 = {};
        const encodedFiles = {};
        for (const fname of Object.keys(files).sort()) {
          const encoded = encodeBundleFileContent(files[fname]);
          const bytes = decodeBundleFileBytes(encoded);
          filesSha256[fname] = sha256Hex(bytes);
          encodedFiles[fname] = encoded;
        }
        const bundleSha256 = sha256Hex(filesSha256);

        const member = getLocalMember();
        const publishedAt = Math.floor(Date.now() / 1000);
        const manifest = {
          targetAppId: cleanTargetAppId,
          version: cleanVersion,
          pearLink: cleanPearLink,
          requestedScopes: [...requestedScopes],
          summary: String(summary || ''),
          authorMemberId: mid,
          authorPub: member.ed25519Pub,
          filesSha256,
          bundleSha256,
          publishedAt
        };
        const ledgerSignable = {
          appId: cleanTargetAppId,
          version: cleanVersion,
          pearLink: cleanPearLink,
          bundleSha256,
          authorMemberId: mid,
          requestedScopes: [...requestedScopes]
        };

        const authorSignature = signDomain(APP_MANIFEST_DOMAIN, ledgerSignable, member.ed25519SeedHex);
        const manifestSignature = signDomain(APP_MANIFEST_DOMAIN, manifest, member.ed25519SeedHex);

        if (runtime.charterLedger._initialized) {
          const op = createSignedCharterOp({
            seq: runtime.charterLedger.getAuditLog().length,
            timestamp: publishedAt,
            type: 'REGISTER_APP_MANIFEST',
            payload: {
              ...ledgerSignable,
              authorSignature
            },
            signers: []
          });
          if (runtime._meshNode.localFeeds.has('charter')) {
            await runtime.applyCharterOp(op);
          } else {
            runtime.charterLedger.applyEntry(op);
          }
        }

        const bundlePackage = {
          manifest,
          files: encodedFiles,
          authorSignature,
          manifestSignature
        };

        const dirCore = await runtime._meshNode.openLocalFeed('app-directory', { valueEncoding: 'json' });
        const seq = dirCore.length;
        await dirCore.append(bundlePackage);
        runtime._appDirectoryFeedKeyHex = dirCore.key.toString('hex');

        return {
          ...bundlePackage,
          directoryFeedKeyHex: runtime._appDirectoryFeedKeyHex,
          seq
        };
      },

      async listApps({ directoryFeedKeyHex = null, minBlocks = 0, timeoutMs = 8000 } = {}) {
        runtime._assertStarted();
        runtime._requireAppScope(mid, aid, 'application_discovery:read');

        let packages = [];
        if (directoryFeedKeyHex) {
          const normalized = assertFeedKeyHex(directoryFeedKeyHex, 'directoryFeedKeyHex');
          const localDirCore = runtime._meshNode.localFeeds.get('app-directory');
          if (localDirCore && localDirCore.key.toString('hex') === normalized) {
            for (let i = 0; i < localDirCore.length; i++) {
              packages.push(await localDirCore.get(i));
            }
          } else {
            const replica = await runtime._meshNode.openRemoteReplica(
              normalized,
              `app-directory-${normalized.slice(0, 12)}`,
              { valueEncoding: 'json' }
            );
            packages = await readAllCoreBlocks(replica, { minBlocks, timeoutMs });
          }
        } else {
          const localDirCore = runtime._meshNode.localFeeds.get('app-directory');
          if (!localDirCore) {
            return [];
          }
          for (let i = 0; i < localDirCore.length; i++) {
            packages.push(await localDirCore.get(i));
          }
        }

        const verified = [];
        for (const pkg of packages) {
          const { manifest } = runtime._verifyAppBundleCore(pkg);
          verified.push({
            ...manifest,
            bundlePackage: pkg
          });
        }
        return verified;
      },

      verifyAppBundle(bundlePackage) {
        runtime._requireAppScope(mid, aid, [
          'application_discovery:read',
          'application_discovery:verify',
          'application_discovery:install'
        ]);
        return runtime._verifyAppBundleCore(bundlePackage);
      },

      async installApp({ bundlePackage, approvedByUser = false, ttlSeconds = 86400 }) {
        runtime._requireAppScope(mid, aid, [
          'application_discovery:install',
          'application_discovery:read'
        ]);
        const { manifest } = runtime._verifyAppBundleCore(bundlePackage);
        if (approvedByUser !== true) {
          throw new UserConsentRequiredError(
            `Installing app "${manifest.targetAppId}" requires explicit { approvedByUser: true }`
          );
        }

        const grant = runtime.authorizeApp({
          memberId: mid,
          appId: manifest.targetAppId,
          scopes: manifest.requestedScopes,
          approvedByUser: true,
          ttlSeconds
        });

        return {
          installed: true,
          appId: manifest.targetAppId,
          version: manifest.version,
          pearLink: manifest.pearLink,
          bundleSha256: manifest.bundleSha256,
          grantedScopes: grant.scopes,
          expiresAt: grant.expiresAt
        };
      }
    });

    return Object.freeze({
      memberId: mid,
      appId: aid,
      identity,
      authorization,
      storage,
      communications,
      publishing,
      federation,
      event,
      applicationDiscovery
    });
  }
}

module.exports = {
  SDK_PUBLISH_DOMAIN,
  CommonwealthRuntime
};
