'use strict';

const crypto = require('node:crypto');
const {
  canonicalJson,
  sha256Hex,
  toExactBuffer,
  verifyDomain
} = require('../../packages/charter');
const { SDK_PUBLISH_DOMAIN } = require('../../packages/sdk');
const { BridgePolicyError, BridgeVerificationError } = require('../errors');
const {
  SECP256K1_N,
  schnorrGetPublicKey,
  schnorrSign,
  schnorrVerify
} = require('./bip340');

const NOSTR_HKDF_INFO = 'cw:bridge:nostr-secp256k1:v1';
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const HEX_128_RE = /^[0-9a-fA-F]{128}$/;

function formatNostrContent(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (content && typeof content === 'object' && typeof content.text === 'string') {
    return content.text;
  }
  return canonicalJson(content);
}

function buildPublishSignable(entry) {
  return {
    appId: entry.appId,
    authorId: entry.authorId,
    authorPub: entry.authorPub,
    feedName: entry.feedName,
    content: entry.content,
    contentSha256: entry.contentSha256,
    metadata: entry.metadata || {},
    publishedAt: entry.publishedAt
  };
}

function verifyPublishedEntrySignature(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new BridgeVerificationError('Published entry must be an object', 'MALFORMED_PUBLISHED_ENTRY');
  }
  if (
    typeof entry.appId !== 'string' ||
    typeof entry.authorId !== 'string' ||
    typeof entry.authorPub !== 'string' ||
    typeof entry.feedName !== 'string' ||
    entry.content === undefined ||
    typeof entry.contentSha256 !== 'string' ||
    !Number.isInteger(entry.publishedAt) ||
    typeof entry.signature !== 'string'
  ) {
    throw new BridgeVerificationError('Published entry is missing required fields', 'MALFORMED_PUBLISHED_ENTRY');
  }

  if (sha256Hex(entry.content) !== entry.contentSha256) {
    throw new BridgeVerificationError('Published entry contentSha256 mismatch', 'CONTENT_DIGEST_MISMATCH');
  }

  const signable = buildPublishSignable(entry);
  if (!verifyDomain(SDK_PUBLISH_DOMAIN, signable, entry.signature, entry.authorPub)) {
    throw new BridgeVerificationError('Published entry Ed25519 signature invalid', 'INVALID_ENTRY_SIGNATURE');
  }
  return signable;
}

function getTagValue(tags, name) {
  for (const tag of tags) {
    if (Array.isArray(tag) && tag[0] === name && typeof tag[1] === 'string') {
      return tag[1];
    }
  }
  return null;
}

/**
 * Deterministically derive a BIP-340 secp256k1 keypair from a 32-byte member masterSeedHex.
 */
function deriveNostrKeypairFromMasterSeed(masterSeedHex) {
  const masterSeedBuf = toExactBuffer(masterSeedHex, 32, 'masterSeedHex');

  let seckeyBuf = null;
  for (let counter = 0; counter < 16; counter++) {
    const info = counter === 0 ? NOSTR_HKDF_INFO : `${NOSTR_HKDF_INFO}#${counter}`;
    const candidate = Buffer.from(
      crypto.hkdfSync('sha256', masterSeedBuf, Buffer.alloc(0), Buffer.from(info, 'utf8'), 32)
    );
    const scalar = BigInt('0x' + candidate.toString('hex'));
    if (scalar >= 1n && scalar < SECP256K1_N) {
      seckeyBuf = candidate;
      break;
    }
  }
  if (!seckeyBuf) {
    throw new Error('Failed to derive valid secp256k1 scalar from masterSeedHex');
  }

  const seckeyHex = seckeyBuf.toString('hex');
  const pubkeyHex = schnorrGetPublicKey(seckeyHex);
  return { seckeyHex, pubkeyHex };
}

/**
 * Export a strictly public, verified Commonwealth published entry to a signed NIP-01 Nostr event.
 */
function exportPublicEntryToNostrEvent({
  publishedEntry,
  exporterMasterSeedHex,
  kind = 1,
  extraTags = []
} = {}) {
  if (!publishedEntry || typeof publishedEntry !== 'object' || Array.isArray(publishedEntry)) {
    throw new BridgeVerificationError('publishedEntry must be an object', 'MALFORMED_PUBLISHED_ENTRY');
  }
  if (!Number.isInteger(kind) || kind < 0) {
    throw new TypeError('kind must be a non-negative integer');
  }
  if (!Array.isArray(extraTags)) {
    throw new TypeError('extraTags must be an array');
  }

  const metadata = publishedEntry.metadata && typeof publishedEntry.metadata === 'object'
    ? publishedEntry.metadata
    : {};
  const visibility = metadata.visibility;
  const contentStr = publishedEntry.content !== undefined ? formatNostrContent(publishedEntry.content) : '';
  const serializedContent =
    typeof publishedEntry.content === 'string'
      ? publishedEntry.content
      : publishedEntry.content !== undefined
        ? canonicalJson(publishedEntry.content)
        : '';

  if (
    publishedEntry.appId === 'cw_mail' ||
    metadata.nonIndexable === true ||
    (visibility !== 'public' && visibility !== 'public-archive') ||
    contentStr.includes('cw-invite:v0:') ||
    serializedContent.includes('cw-invite:v0:') ||
    contentStr.includes('masterSeedHex') ||
    serializedContent.includes('masterSeedHex')
  ) {
    throw new BridgePolicyError(
      'Only public, indexable entries without secret invite or key material may be exported to Nostr',
      'NON_PUBLIC_NOSTR_EXPORT_FORBIDDEN'
    );
  }

  verifyPublishedEntrySignature(publishedEntry);

  const { seckeyHex, pubkeyHex } = deriveNostrKeypairFromMasterSeed(exporterMasterSeedHex);

  const tags = [
    ['cw-foundation', 'pear-hypercore'],
    ['cw-author-id', publishedEntry.authorId],
    ['cw-author-ed25519', publishedEntry.authorPub],
    ['cw-content-sha256', publishedEntry.contentSha256],
    ['cw-ed25519-sig', publishedEntry.signature],
    ...extraTags.map((tag) => {
      if (!Array.isArray(tag)) {
        throw new TypeError('Each extraTag must be an array of strings');
      }
      return tag.map((item) => String(item));
    })
  ];

  const serialized = JSON.stringify([
    0,
    pubkeyHex,
    publishedEntry.publishedAt,
    kind,
    tags,
    contentStr
  ]);
  const id = sha256Hex(Buffer.from(serialized, 'utf8'));
  const sig = schnorrSign(id, seckeyHex);

  return {
    id,
    pubkey: pubkeyHex,
    created_at: publishedEntry.publishedAt,
    kind,
    tags,
    content: contentStr,
    sig
  };
}

/**
 * Verify a NIP-01 Nostr event (id digest + BIP-340 Schnorr signature) and optionally
 * cross-verify Commonwealth Ed25519 provenance tags against originalPublishedEntry.
 */
function verifyNostrBridgedEvent(event, { originalPublishedEntry = null } = {}) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new BridgeVerificationError('Nostr event must be an object', 'MALFORMED_NOSTR_EVENT');
  }
  if (
    typeof event.id !== 'string' ||
    !HEX_64_RE.test(event.id) ||
    typeof event.pubkey !== 'string' ||
    !HEX_64_RE.test(event.pubkey) ||
    !Number.isInteger(event.created_at) ||
    !Number.isInteger(event.kind) ||
    !Array.isArray(event.tags) ||
    typeof event.content !== 'string' ||
    typeof event.sig !== 'string' ||
    !HEX_128_RE.test(event.sig)
  ) {
    throw new BridgeVerificationError('Malformed NIP-01 Nostr event structure', 'MALFORMED_NOSTR_EVENT');
  }

  const normalizedId = event.id.toLowerCase();
  const normalizedPubkey = event.pubkey.toLowerCase();
  const serialized = JSON.stringify([
    0,
    normalizedPubkey,
    event.created_at,
    event.kind,
    event.tags,
    event.content
  ]);
  const computedId = sha256Hex(Buffer.from(serialized, 'utf8'));
  if (computedId !== normalizedId) {
    throw new BridgeVerificationError('NIP-01 event id does not match canonical serialization digest', 'NOSTR_EVENT_ID_MISMATCH');
  }

  if (!schnorrVerify(normalizedId, normalizedPubkey, event.sig)) {
    throw new BridgeVerificationError('BIP-340 Schnorr signature verification failed', 'NOSTR_SCHNORR_SIG_INVALID');
  }

  const authorId = getTagValue(event.tags, 'cw-author-id');
  const authorEd25519Pub = getTagValue(event.tags, 'cw-author-ed25519');
  const contentSha256 = getTagValue(event.tags, 'cw-content-sha256');
  const ed25519Sig = getTagValue(event.tags, 'cw-ed25519-sig');

  if (originalPublishedEntry !== null && originalPublishedEntry !== undefined) {
    verifyPublishedEntrySignature(originalPublishedEntry);

    if (
      authorId !== originalPublishedEntry.authorId ||
      authorEd25519Pub !== originalPublishedEntry.authorPub ||
      contentSha256 !== originalPublishedEntry.contentSha256 ||
      ed25519Sig !== originalPublishedEntry.signature
    ) {
      throw new BridgeVerificationError(
        'Nostr event Commonwealth provenance tags do not match originalPublishedEntry',
        'COMMONWEALTH_TAG_MISMATCH'
      );
    }

    if (
      event.created_at !== originalPublishedEntry.publishedAt ||
      event.content !== formatNostrContent(originalPublishedEntry.content)
    ) {
      throw new BridgeVerificationError(
        'Nostr event content or timestamp does not match originalPublishedEntry',
        'COMMONWEALTH_CONTENT_MISMATCH'
      );
    }
  }

  return {
    valid: true,
    id: normalizedId,
    pubkey: normalizedPubkey,
    createdAt: event.created_at,
    kind: event.kind,
    authorId,
    authorEd25519Pub,
    contentSha256,
    commonwealthVerified: Boolean(originalPublishedEntry)
  };
}

module.exports = {
  NOSTR_HKDF_INFO,
  deriveNostrKeypairFromMasterSeed,
  exportPublicEntryToNostrEvent,
  verifyNostrBridgedEvent
};
