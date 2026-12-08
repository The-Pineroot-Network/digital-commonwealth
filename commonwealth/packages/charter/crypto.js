'use strict';

const crypto = require('node:crypto');

const ED25519_SPKI_PREFIX = '302a300506032b6570032100';
const ED25519_PKCS8_PREFIX = '302e020100300506032b657004220420';
const X25519_SPKI_PREFIX = '302a300506032b656e032100';
const X25519_PKCS8_PREFIX = '302e020100300506032b656e04220420';

const ED25519_SPKI_PREFIX_BUF = Buffer.from(ED25519_SPKI_PREFIX, 'hex');
const ED25519_PKCS8_PREFIX_BUF = Buffer.from(ED25519_PKCS8_PREFIX, 'hex');
const X25519_SPKI_PREFIX_BUF = Buffer.from(X25519_SPKI_PREFIX, 'hex');
const X25519_PKCS8_PREFIX_BUF = Buffer.from(X25519_PKCS8_PREFIX, 'hex');

/**
 * Convert a Buffer, Uint8Array, or hex string into a Buffer of exact byte length.
 */
function toExactBuffer(input, expectedBytes, label) {
  let buf;
  if (Buffer.isBuffer(input)) {
    buf = input;
  } else if (input instanceof Uint8Array) {
    buf = Buffer.from(input);
  } else if (typeof input === 'string') {
    const normalized = input.trim();
    if (!/^[0-9a-fA-F]*$/.test(normalized) || normalized.length % 2 !== 0) {
      throw new TypeError(`${label} must be valid hex`);
    }
    buf = Buffer.from(normalized, 'hex');
  } else {
    throw new TypeError(`${label} must be a Buffer, Uint8Array, or hex string`);
  }

  if (expectedBytes !== null && expectedBytes !== undefined && buf.length !== expectedBytes) {
    throw new RangeError(`${label} must be exactly ${expectedBytes} bytes (got ${buf.length})`);
  }
  return buf;
}

/**
 * Convert an arbitrary message input into a Buffer.
 */
function toMessageBuffer(input, label = 'message') {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) return Buffer.from(input);
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  throw new TypeError(`${label} must be a Buffer, Uint8Array, or string`);
}

/**
 * Deterministic recursive sorted-key representation omitting undefined object properties.
 */
function canonicalValue(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('hex');
  }
  if (typeof value.toJSON === 'function') {
    return canonicalValue(value.toJSON());
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalValue(item));
  }
  const out = {};
  const keys = Object.keys(value).sort();
  for (const key of keys) {
    const prop = value[key];
    if (prop === undefined || typeof prop === 'function' || typeof prop === 'symbol') {
      continue;
    }
    out[key] = canonicalValue(prop);
  }
  return out;
}

/**
 * Deterministic sorted-key JSON serialization.
 */
function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value));
}

/**
 * Compute SHA-256 hex digest of a Buffer, UTF-8 string, or canonicalJson(object).
 */
function sha256Hex(input) {
  let buf;
  if (Buffer.isBuffer(input)) {
    buf = input;
  } else if (input instanceof Uint8Array) {
    buf = Buffer.from(input);
  } else if (typeof input === 'string') {
    buf = Buffer.from(input, 'utf8');
  } else {
    buf = Buffer.from(canonicalJson(input), 'utf8');
  }
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function wrapWithPrefix(raw32, prefixBuf, label) {
  const raw = toExactBuffer(raw32, 32, label);
  return Buffer.concat([prefixBuf, raw]);
}

function unwrapPrefix(derInput, prefixBuf, label) {
  const der = toExactBuffer(derInput, prefixBuf.length + 32, label);
  if (!der.subarray(0, prefixBuf.length).equals(prefixBuf)) {
    throw new Error(`Invalid ASN.1 DER prefix for ${label}`);
  }
  return der.subarray(prefixBuf.length);
}

function ed25519RawPubToDer(rawPub) {
  return wrapWithPrefix(rawPub, ED25519_SPKI_PREFIX_BUF, 'ed25519RawPub');
}

function ed25519DerToRawPub(derPub) {
  return unwrapPrefix(derPub, ED25519_SPKI_PREFIX_BUF, 'ed25519DerPub');
}

function ed25519SeedToDer(seed32) {
  return wrapWithPrefix(seed32, ED25519_PKCS8_PREFIX_BUF, 'ed25519Seed');
}

function ed25519DerToSeed(derPriv) {
  return unwrapPrefix(derPriv, ED25519_PKCS8_PREFIX_BUF, 'ed25519DerPriv');
}

function x25519RawPubToDer(rawPub) {
  return wrapWithPrefix(rawPub, X25519_SPKI_PREFIX_BUF, 'x25519RawPub');
}

function x25519DerToRawPub(derPub) {
  return unwrapPrefix(derPub, X25519_SPKI_PREFIX_BUF, 'x25519DerPub');
}

function x25519RawPrivToDer(rawPriv) {
  return wrapWithPrefix(rawPriv, X25519_PKCS8_PREFIX_BUF, 'x25519RawPriv');
}

function x25519DerToRawPriv(derPriv) {
  return unwrapPrefix(derPriv, X25519_PKCS8_PREFIX_BUF, 'x25519DerPriv');
}

/**
 * Derive an RFC 8032 Ed25519 keypair from a 32-byte seed (Buffer or hex).
 */
function ed25519KeypairFromSeed(seed32BufOrHex) {
  const seedBuf = toExactBuffer(seed32BufOrHex, 32, 'ed25519Seed');
  const privateKeyDerBuf = ed25519SeedToDer(seedBuf);
  const privKey = crypto.createPrivateKey({ key: privateKeyDerBuf, format: 'der', type: 'pkcs8' });
  const pubKey = crypto.createPublicKey(privKey);
  const publicKeyDerBuf = pubKey.export({ format: 'der', type: 'spki' });
  const rawPubBuf = ed25519DerToRawPub(publicKeyDerBuf);

  return {
    seedHex: seedBuf.toString('hex'),
    publicKeyHex: rawPubBuf.toString('hex'),
    privateKeyDerHex: privateKeyDerBuf.toString('hex'),
    publicKeyDerHex: publicKeyDerBuf.toString('hex')
  };
}

/**
 * Generate a fresh random Ed25519 keypair.
 */
function generateEd25519Keypair() {
  return ed25519KeypairFromSeed(crypto.randomBytes(32));
}

/**
 * Derive an X25519 keypair from a 32-byte private key scalar (Buffer or hex).
 */
function x25519KeypairFromPrivateKey(priv32BufOrHex) {
  const privBuf = toExactBuffer(priv32BufOrHex, 32, 'x25519PrivateKey');
  const privateKeyDerBuf = x25519RawPrivToDer(privBuf);
  const privKey = crypto.createPrivateKey({ key: privateKeyDerBuf, format: 'der', type: 'pkcs8' });
  const pubKey = crypto.createPublicKey(privKey);
  const publicKeyDerBuf = pubKey.export({ format: 'der', type: 'spki' });
  const rawPubBuf = x25519DerToRawPub(publicKeyDerBuf);

  return {
    publicKeyHex: rawPubBuf.toString('hex'),
    privateKeyHex: privBuf.toString('hex'),
    publicKeyDerHex: publicKeyDerBuf.toString('hex'),
    privateKeyDerHex: privateKeyDerBuf.toString('hex')
  };
}

/**
 * Generate a fresh random X25519 keypair.
 */
function generateX25519Keypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const publicKeyDerBuf = publicKey.export({ format: 'der', type: 'spki' });
  const privateKeyDerBuf = privateKey.export({ format: 'der', type: 'pkcs8' });
  const rawPubBuf = x25519DerToRawPub(publicKeyDerBuf);
  const rawPrivBuf = x25519DerToRawPriv(privateKeyDerBuf);

  return {
    publicKeyHex: rawPubBuf.toString('hex'),
    privateKeyHex: rawPrivBuf.toString('hex'),
    publicKeyDerHex: publicKeyDerBuf.toString('hex'),
    privateKeyDerHex: privateKeyDerBuf.toString('hex')
  };
}

function resolveEd25519PrivateKey(seedOrPrivDerHex) {
  const buf = toExactBuffer(seedOrPrivDerHex, null, 'ed25519PrivateKey');
  let derBuf;
  if (buf.length === 32) {
    derBuf = ed25519SeedToDer(buf);
  } else if (buf.length === ED25519_PKCS8_PREFIX_BUF.length + 32) {
    // Validate prefix
    ed25519DerToSeed(buf);
    derBuf = buf;
  } else {
    throw new RangeError('ed25519 private key must be 32-byte seed or 48-byte PKCS8 DER');
  }
  return crypto.createPrivateKey({ key: derBuf, format: 'der', type: 'pkcs8' });
}

function resolveEd25519PublicKey(rawPubOrDerHex) {
  const buf = toExactBuffer(rawPubOrDerHex, null, 'ed25519PublicKey');
  let derBuf;
  if (buf.length === 32) {
    derBuf = ed25519RawPubToDer(buf);
  } else if (buf.length === ED25519_SPKI_PREFIX_BUF.length + 32) {
    ed25519DerToRawPub(buf);
    derBuf = buf;
  } else {
    throw new RangeError('ed25519 public key must be 32-byte raw or 44-byte SPKI DER');
  }
  return crypto.createPublicKey({ key: derBuf, format: 'der', type: 'spki' });
}

function resolveX25519PrivateKey(rawPrivOrDerHex) {
  const buf = toExactBuffer(rawPrivOrDerHex, null, 'x25519PrivateKey');
  let derBuf;
  if (buf.length === 32) {
    derBuf = x25519RawPrivToDer(buf);
  } else if (buf.length === X25519_PKCS8_PREFIX_BUF.length + 32) {
    x25519DerToRawPriv(buf);
    derBuf = buf;
  } else {
    throw new RangeError('x25519 private key must be 32-byte raw or 48-byte PKCS8 DER');
  }
  return crypto.createPrivateKey({ key: derBuf, format: 'der', type: 'pkcs8' });
}

function resolveX25519PublicKey(rawPubOrDerHex) {
  const buf = toExactBuffer(rawPubOrDerHex, null, 'x25519PublicKey');
  let derBuf;
  if (buf.length === 32) {
    derBuf = x25519RawPubToDer(buf);
  } else if (buf.length === X25519_SPKI_PREFIX_BUF.length + 32) {
    x25519DerToRawPub(buf);
    derBuf = buf;
  } else {
    throw new RangeError('x25519 public key must be 32-byte raw or 44-byte SPKI DER');
  }
  return crypto.createPublicKey({ key: derBuf, format: 'der', type: 'spki' });
}

/**
 * Sign a raw message Buffer with Ed25519 (seed or PKCS8 DER), returning 64-byte hex signature.
 */
function signRawEd25519(messageBuf, seedOrPrivDerHex) {
  const msg = toMessageBuffer(messageBuf, 'messageBuf');
  const privKey = resolveEd25519PrivateKey(seedOrPrivDerHex);
  return crypto.sign(null, msg, privKey).toString('hex');
}

/**
 * Verify a raw Ed25519 signature. Returns false gracefully on malformed inputs.
 */
function verifyRawEd25519(messageBuf, signatureHex, rawPubOrDerHex) {
  try {
    const msg = toMessageBuffer(messageBuf, 'messageBuf');
    const sigBuf = toExactBuffer(signatureHex, 64, 'signatureHex');
    const pubKey = resolveEd25519PublicKey(rawPubOrDerHex);
    return crypto.verify(null, msg, pubKey, sigBuf);
  } catch {
    return false;
  }
}

function domainMessageBuffer(domain, payload) {
  if (typeof domain !== 'string' || domain.length === 0) {
    throw new TypeError('domain must be a non-empty string');
  }
  return Buffer.from(`${domain}\n${canonicalJson(payload)}`, 'utf8');
}

/**
 * Sign a domain-separated canonical JSON payload with Ed25519.
 */
function signDomain(domain, payload, seedOrPrivDerHex) {
  return signRawEd25519(domainMessageBuffer(domain, payload), seedOrPrivDerHex);
}

/**
 * Verify a domain-separated canonical JSON signature with Ed25519.
 */
function verifyDomain(domain, payload, signatureHex, rawPubOrDerHex) {
  try {
    return verifyRawEd25519(domainMessageBuffer(domain, payload), signatureHex, rawPubOrDerHex);
  } catch {
    return false;
  }
}

/**
 * RFC 8439 ChaCha20-Poly1305 AEAD seal -> Buffer.concat([ciphertext, tag16]).
 */
function chacha20Poly1305Seal(key32Buf, nonce12Buf, plaintextBuf, aadBuf = Buffer.alloc(0)) {
  const key = toExactBuffer(key32Buf, 32, 'key32Buf');
  const nonce = toExactBuffer(nonce12Buf, 12, 'nonce12Buf');
  const plaintext = toMessageBuffer(plaintextBuf, 'plaintextBuf');
  const aad = toMessageBuffer(aadBuf, 'aadBuf');

  const cipher = crypto.createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  if (aad.length > 0) {
    cipher.setAAD(aad);
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([ciphertext, tag]);
}

/**
 * RFC 8439 ChaCha20-Poly1305 AEAD open -> plaintext Buffer (throws on tamper/wrong key/AAD).
 */
function chacha20Poly1305Open(key32Buf, nonce12Buf, sealedBuf, aadBuf = Buffer.alloc(0)) {
  const key = toExactBuffer(key32Buf, 32, 'key32Buf');
  const nonce = toExactBuffer(nonce12Buf, 12, 'nonce12Buf');
  const sealed = toMessageBuffer(sealedBuf, 'sealedBuf');
  const aad = toMessageBuffer(aadBuf, 'aadBuf');

  if (sealed.length < 16) {
    throw new RangeError('sealedBuf must be at least 16 bytes (authentication tag missing)');
  }

  const ciphertext = sealed.subarray(0, sealed.length - 16);
  const tag = sealed.subarray(sealed.length - 16);

  const decipher = crypto.createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  if (aad.length > 0) {
    decipher.setAAD(aad);
  }
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/**
 * Seal an end-to-end encrypted, double-signed correspondence envelope.
 */
function sealCorrespondenceEnvelope({ sender, recipientPublic, plaintext, context = 'default' }) {
  if (!sender || !sender.id) {
    throw new TypeError('sender with id is required');
  }
  const senderPriv = sender.ed25519SeedHex || sender.ed25519Priv || sender.seedHex;
  if (!senderPriv) {
    throw new TypeError('sender must provide ed25519SeedHex or ed25519Priv');
  }
  const senderEd25519Pub = sender.ed25519Pub ||
    (toExactBuffer(senderPriv, null, 'senderPriv').length === 32
      ? ed25519KeypairFromSeed(senderPriv).publicKeyHex
      : ed25519KeypairFromSeed(ed25519DerToSeed(senderPriv)).publicKeyHex);

  if (!recipientPublic || !recipientPublic.id || !recipientPublic.x25519Pub) {
    throw new TypeError('recipientPublic must provide id and x25519Pub');
  }

  const bodyValue = Buffer.isBuffer(plaintext) ? plaintext.toString('utf8') : plaintext;
  const innerPayload = {
    context,
    senderId: sender.id,
    recipientId: recipientPublic.id,
    body: bodyValue
  };
  const innerSignature = signDomain('cw:e2ee-inner:v1', innerPayload, senderPriv);
  const innerBytes = Buffer.from(
    canonicalJson({ payload: innerPayload, signature: innerSignature }),
    'utf8'
  );

  const eph = generateX25519Keypair();
  const ephPrivObj = resolveX25519PrivateKey(eph.privateKeyDerHex);
  const recPubObj = resolveX25519PublicKey(recipientPublic.x25519Pub);
  const sharedSecret = crypto.diffieHellman({ privateKey: ephPrivObj, publicKey: recPubObj });

  const salt = crypto.randomBytes(16);
  const nonce = crypto.randomBytes(12);
  const header = {
    version: 'v1',
    context,
    senderId: sender.id,
    senderEd25519Pub,
    recipientId: recipientPublic.id,
    ephemeralX25519Pub: eph.publicKeyHex,
    saltHex: salt.toString('hex'),
    nonceHex: nonce.toString('hex')
  };

  const aadBuf = Buffer.from(canonicalJson(header), 'utf8');
  const info = Buffer.from(`cw:e2ee-key:v1|${context}|${sender.id}|${recipientPublic.id}`, 'utf8');
  const symKey = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, info, 32));

  const sealedBuf = chacha20Poly1305Seal(symKey, nonce, innerBytes, aadBuf);
  const ciphertextHex = sealedBuf.toString('hex');
  const outerSignature = signDomain(
    'cw:e2ee-outer:v1',
    { header, ciphertextHex },
    senderPriv
  );

  return {
    header,
    ciphertextHex,
    outerSignature
  };
}

/**
 * Verify and open an end-to-end encrypted correspondence envelope.
 */
function openCorrespondenceEnvelope(envelope, recipientIdentity, expectedSenderEd25519Pub = null) {
  if (!envelope || typeof envelope !== 'object' || !envelope.header || typeof envelope.ciphertextHex !== 'string' || typeof envelope.outerSignature !== 'string') {
    throw new TypeError('Malformed correspondence envelope');
  }
  const { header, ciphertextHex, outerSignature } = envelope;

  if (expectedSenderEd25519Pub !== null && expectedSenderEd25519Pub !== undefined) {
    if (header.senderEd25519Pub !== expectedSenderEd25519Pub) {
      throw new Error('Sender Ed25519 public key mismatch');
    }
  }

  const outerOk = verifyDomain(
    'cw:e2ee-outer:v1',
    { header, ciphertextHex },
    outerSignature,
    header.senderEd25519Pub
  );
  if (!outerOk) {
    throw new Error('Invalid outer correspondence envelope signature');
  }

  if (!recipientIdentity || typeof recipientIdentity !== 'object') {
    throw new TypeError('recipientIdentity is required');
  }
  if (recipientIdentity.id && recipientIdentity.id !== header.recipientId) {
    throw new Error('Envelope recipientId does not match recipientIdentity.id');
  }

  const recipientX25519Priv = recipientIdentity.x25519Priv || recipientIdentity.x25519PrivateKeyHex || recipientIdentity.x25519PrivDerHex;
  if (!recipientX25519Priv) {
    throw new TypeError('recipientIdentity must provide x25519Priv');
  }

  const recPrivObj = resolveX25519PrivateKey(recipientX25519Priv);
  const ephPubObj = resolveX25519PublicKey(header.ephemeralX25519Pub);
  const sharedSecret = crypto.diffieHellman({ privateKey: recPrivObj, publicKey: ephPubObj });

  const salt = toExactBuffer(header.saltHex, 16, 'header.saltHex');
  const nonce = toExactBuffer(header.nonceHex, 12, 'header.nonceHex');
  const info = Buffer.from(
    `cw:e2ee-key:v1|${header.context}|${header.senderId}|${header.recipientId}`,
    'utf8'
  );
  const symKey = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, info, 32));
  const aadBuf = Buffer.from(canonicalJson(header), 'utf8');
  const sealedBuf = toExactBuffer(ciphertextHex, null, 'ciphertextHex');

  const innerBytes = chacha20Poly1305Open(symKey, nonce, sealedBuf, aadBuf);
  const parsed = JSON.parse(innerBytes.toString('utf8'));
  if (!parsed || !parsed.payload || typeof parsed.signature !== 'string') {
    throw new Error('Malformed decrypted inner envelope');
  }

  const innerOk = verifyDomain(
    'cw:e2ee-inner:v1',
    parsed.payload,
    parsed.signature,
    header.senderEd25519Pub
  );
  if (!innerOk) {
    throw new Error('Invalid inner correspondence payload signature');
  }

  if (
    parsed.payload.context !== header.context ||
    parsed.payload.senderId !== header.senderId ||
    parsed.payload.recipientId !== header.recipientId
  ) {
    throw new Error('Inner correspondence payload metadata does not match envelope header');
  }

  return {
    context: parsed.payload.context,
    senderId: parsed.payload.senderId,
    recipientId: parsed.payload.recipientId,
    senderEd25519Pub: header.senderEd25519Pub,
    plaintext: parsed.payload.body,
    innerSignature: parsed.signature
  };
}

module.exports = {
  ED25519_SPKI_PREFIX,
  ED25519_PKCS8_PREFIX,
  X25519_SPKI_PREFIX,
  X25519_PKCS8_PREFIX,
  toExactBuffer,
  canonicalValue,
  canonicalJson,
  sha256Hex,
  ed25519RawPubToDer,
  ed25519DerToRawPub,
  ed25519SeedToDer,
  ed25519DerToSeed,
  x25519RawPubToDer,
  x25519DerToRawPub,
  x25519RawPrivToDer,
  x25519DerToRawPriv,
  ed25519KeypairFromSeed,
  generateEd25519Keypair,
  x25519KeypairFromPrivateKey,
  generateX25519Keypair,
  signRawEd25519,
  verifyRawEd25519,
  signDomain,
  verifyDomain,
  chacha20Poly1305Seal,
  chacha20Poly1305Open,
  sealCorrespondenceEnvelope,
  openCorrespondenceEnvelope
};
