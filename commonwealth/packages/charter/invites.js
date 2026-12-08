'use strict';

const crypto = require('node:crypto');
const {
  canonicalJson,
  sha256Hex,
  ed25519KeypairFromSeed,
  signDomain,
  verifyDomain
} = require('./crypto');

const INVITE_PREFIX = 'cw-invite:v0:';
const INVITE_DOMAIN = 'cw:invite:v0';

const EMAIL_PII_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_PII_RE = /(?:\+?\d[\d\s\-().]{6,}\d)/;

class InviteError extends Error {
  constructor(code, message, recoveryHint) {
    super(message);
    this.name = 'InviteError';
    this.code = code;
    this.recoveryHint = recoveryHint;
  }
}

function assertNoPiiHint(recipientHint) {
  if (recipientHint === null || recipientHint === undefined) {
    return;
  }
  if (typeof recipientHint !== 'string') {
    throw new InviteError(
      'INVALID_RECIPIENT_HINT',
      'recipientHint must be a non-PII string or null',
      'Provide a pseudonymous handle or omit recipientHint.'
    );
  }
  if (EMAIL_PII_RE.test(recipientHint) || PHONE_PII_RE.test(recipientHint)) {
    throw new InviteError(
      'PII_NOT_ALLOWED',
      'recipientHint must not contain email addresses or phone numbers',
      'Replace any email or phone number with an opaque pseudonymous handle or omit recipientHint.'
    );
  }
}

/**
 * Create and sign a zero-PII single-use cw-invite:v0: packet.
 */
function createInvitePacket({
  charterPub,
  issuerStewardId,
  issuerSeedHex,
  operators = [],
  ttlSeconds = 86400,
  recipientHint = null,
  now = Math.floor(Date.now() / 1000)
}) {
  if (typeof charterPub !== 'string' || charterPub.length !== 64) {
    throw new InviteError(
      'INVALID_CHARTER_PUB',
      'charterPub must be a 64-character hex string',
      'Provide the 32-byte charter public key hex string from the genesis charter.'
    );
  }
  if (typeof issuerStewardId !== 'string' || issuerStewardId.trim().length === 0) {
    throw new InviteError(
      'INVALID_ISSUER',
      'issuerStewardId must be a non-empty string',
      'Specify the issuing steward identifier.'
    );
  }
  if (typeof ttlSeconds !== 'number' || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new InviteError(
      'INVALID_TTL',
      'ttlSeconds must be a positive number',
      'Choose a positive invite validity window in seconds (e.g. 86400).'
    );
  }
  assertNoPiiHint(recipientHint);

  const issuerKp = ed25519KeypairFromSeed(issuerSeedHex);
  const nonce = crypto.randomBytes(16).toString('hex');

  const payload = {
    version: 'v0',
    nonce,
    charterPub,
    issuerStewardId: issuerStewardId.trim(),
    issuerPub: issuerKp.publicKeyHex,
    operators: Array.isArray(operators) ? operators : [],
    issuedAt: now,
    expiresAt: now + ttlSeconds,
    ...(recipientHint ? { recipientHint } : {})
  };

  const signature = signDomain(INVITE_DOMAIN, payload, issuerKp.seedHex);
  const encoded = Buffer.from(canonicalJson({ payload, signature }), 'utf8').toString('base64url');
  const checksum = sha256Hex(encoded).slice(0, 8);

  return `${INVITE_PREFIX}${encoded}.${checksum}`;
}

function isTrustedSteward(trustedStewardPubs, stewardId, issuerPub) {
  if (!trustedStewardPubs) {
    return false;
  }
  if (trustedStewardPubs instanceof Set) {
    return trustedStewardPubs.has(issuerPub);
  }
  if (Array.isArray(trustedStewardPubs)) {
    return trustedStewardPubs.includes(issuerPub);
  }
  if (trustedStewardPubs instanceof Map) {
    return trustedStewardPubs.get(stewardId) === issuerPub;
  }
  if (typeof trustedStewardPubs === 'object') {
    return trustedStewardPubs[stewardId] === issuerPub;
  }
  return false;
}

function isNonceUsed(usedNonces, nonce) {
  if (!usedNonces) {
    return false;
  }
  if (typeof usedNonces.has === 'function') {
    return usedNonces.has(nonce);
  }
  if (Array.isArray(usedNonces)) {
    return usedNonces.includes(nonce);
  }
  return Boolean(usedNonces[nonce]);
}

/**
 * Decode, checksum-verify, signature-verify and policy-check a cw-invite:v0: packet.
 */
function decodeAndVerifyInvite(
  code,
  { trustedStewardPubs, usedNonces = new Set(), now = Math.floor(Date.now() / 1000) } = {}
) {
  if (typeof code !== 'string' || !code.startsWith(INVITE_PREFIX)) {
    throw new InviteError(
      'MALFORMED_PREFIX',
      `Invite code must begin with "${INVITE_PREFIX}"`,
      `Check that the invite string begins with "${INVITE_PREFIX}" and was not truncated.`
    );
  }

  const rest = code.slice(INVITE_PREFIX.length);
  const dotIdx = rest.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === rest.length - 1) {
    throw new InviteError(
      'CHECKSUM_MISMATCH',
      'Invite code is missing its trailing checksum separator',
      'Copy the full invite token including the 8-character checksum after the final period.'
    );
  }

  const encoded = rest.slice(0, dotIdx);
  const checksum = rest.slice(dotIdx + 1);
  const expectedChecksum = sha256Hex(encoded).slice(0, 8);
  if (checksum !== expectedChecksum) {
    throw new InviteError(
      'CHECKSUM_MISMATCH',
      'Invite packet checksum does not match payload',
      'Verify there are no typos, whitespace breaks or missing characters in the invite code, or request a fresh invite.'
    );
  }

  let packet;
  try {
    const jsonStr = Buffer.from(encoded, 'base64url').toString('utf8');
    packet = JSON.parse(jsonStr);
  } catch {
    throw new InviteError(
      'MALFORMED_PAYLOAD',
      'Invite packet payload is not valid base64url JSON',
      'Request a newly generated invite packet from an active steward.'
    );
  }

  if (
    !packet ||
    typeof packet !== 'object' ||
    !packet.payload ||
    typeof packet.signature !== 'string' ||
    packet.payload.version !== 'v0'
  ) {
    throw new InviteError(
      'MALFORMED_PAYLOAD',
      'Invite packet is missing required v0 payload or signature fields',
      'Request a valid v0 invite packet from an active steward.'
    );
  }

  const { payload, signature } = packet;
  assertNoPiiHint(payload.recipientHint);

  if (!isTrustedSteward(trustedStewardPubs, payload.issuerStewardId, payload.issuerPub)) {
    throw new InviteError(
      'UNTRUSTED_ISSUER',
      `Issuing steward "${payload.issuerStewardId}" is not in the trusted steward set`,
      'Sync the latest charter ledger so rotated stewards are recognized, or request an invite from a current active steward.'
    );
  }

  if (!verifyDomain(INVITE_DOMAIN, payload, signature, payload.issuerPub)) {
    throw new InviteError(
      'INVALID_SIGNATURE',
      'Invite signature verification failed',
      'Do not trust this invite; ask an active steward to issue a freshly signed invite packet.'
    );
  }

  if (typeof payload.expiresAt !== 'number' || now >= payload.expiresAt) {
    throw new InviteError(
      'EXPIRED_INVITE',
      'Invite packet has expired',
      'Ask an active steward to issue a fresh invite packet with a current expiration time.'
    );
  }

  if (typeof payload.nonce !== 'string' || payload.nonce.length === 0) {
    throw new InviteError(
      'MALFORMED_PAYLOAD',
      'Invite packet is missing a single-use nonce',
      'Request a fresh invite packet from an active steward.'
    );
  }

  if (isNonceUsed(usedNonces, payload.nonce)) {
    throw new InviteError(
      'TOKEN_ALREADY_USED',
      'Invite token has already been redeemed',
      'Each cw-invite:v0 token is strictly single-use; request a new invite packet if admission is still needed.'
    );
  }

  return {
    ...payload,
    signature
  };
}

module.exports = {
  INVITE_PREFIX,
  InviteError,
  createInvitePacket,
  decodeAndVerifyInvite
};
