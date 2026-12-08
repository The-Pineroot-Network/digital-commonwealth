'use strict';

const crypto = require('node:crypto');
const {
  toExactBuffer,
  canonicalJson,
  sha256Hex,
  ed25519KeypairFromSeed,
  generateEd25519Keypair,
  x25519KeypairFromPrivateKey,
  generateX25519Keypair,
  signDomain,
  verifyDomain,
  chacha20Poly1305Seal,
  chacha20Poly1305Open
} = require('./crypto');

const BUNDLE_VERSION = 'cw-identity-bundle:v1';
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

/**
 * Create a portable member identity with HKDF-derived master Ed25519 & X25519 keys.
 */
function createMemberIdentity({ label, masterSeedHex = null } = {}) {
  if (typeof label !== 'string' || label.trim().length === 0) {
    throw new TypeError('label must be a non-empty string');
  }
  const masterSeedBuf = masterSeedHex
    ? toExactBuffer(masterSeedHex, 32, 'masterSeedHex')
    : crypto.randomBytes(32);

  const edSeed = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      masterSeedBuf,
      Buffer.alloc(0),
      Buffer.from('cw:identity:master-ed25519:v1', 'utf8'),
      32
    )
  );
  const xPrivRaw = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      masterSeedBuf,
      Buffer.alloc(0),
      Buffer.from('cw:identity:master-x25519:v1', 'utf8'),
      32
    )
  );

  const edKp = ed25519KeypairFromSeed(edSeed);
  const xKp = x25519KeypairFromPrivateKey(xPrivRaw);
  const id = sha256Hex(Buffer.from(edKp.publicKeyHex, 'hex')).slice(0, 16);

  return {
    id,
    label: label.trim(),
    masterSeedHex: masterSeedBuf.toString('hex'),
    ed25519Pub: edKp.publicKeyHex,
    ed25519SeedHex: edKp.seedHex,
    ed25519PrivDerHex: edKp.privateKeyDerHex,
    x25519Pub: xKp.publicKeyHex,
    x25519Priv: xKp.privateKeyHex,
    x25519PrivDerHex: xKp.privateKeyDerHex,
    devices: []
  };
}

/**
 * Return a strictly public view of a member identity, stripping all private seeds and keys.
 */
function publicIdentityView(identity) {
  if (!identity || typeof identity !== 'object') {
    throw new TypeError('identity is required');
  }
  const devices = Array.isArray(identity.devices)
    ? identity.devices.map((dev) => ({
        deviceId: dev.deviceId,
        deviceEd25519Pub: dev.deviceEd25519Pub,
        deviceX25519Pub: dev.deviceX25519Pub,
        scopes: Array.isArray(dev.scopes) ? [...dev.scopes] : [],
        issuedAt: dev.issuedAt,
        expiresAt: dev.expiresAt,
        delegationCert: dev.delegationCert
      }))
    : [];

  return {
    id: identity.id,
    label: identity.label,
    ed25519Pub: identity.ed25519Pub,
    x25519Pub: identity.x25519Pub,
    devices
  };
}

/**
 * Generate a bounded device subkey pair and a master-signed delegation certificate.
 */
function delegateDeviceSubkey(
  identity,
  { deviceId, scopes, expiresAt, now = Math.floor(Date.now() / 1000) }
) {
  if (!identity || !identity.ed25519SeedHex || !identity.ed25519Pub || !identity.id) {
    throw new TypeError('Valid member identity with master signing key is required');
  }
  if (typeof deviceId !== 'string' || deviceId.trim().length === 0) {
    throw new TypeError('deviceId must be a non-empty string');
  }
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new TypeError('scopes must be a non-empty array of scope strings');
  }
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) || expiresAt <= now) {
    throw new RangeError('expiresAt must be a timestamp greater than now');
  }

  const deviceEd = generateEd25519Keypair();
  const deviceX = generateX25519Keypair();
  const certPayload = {
    memberId: identity.id,
    masterEd25519Pub: identity.ed25519Pub,
    deviceId: deviceId.trim(),
    deviceEd25519Pub: deviceEd.publicKeyHex,
    deviceX25519Pub: deviceX.publicKeyHex,
    scopes: [...scopes],
    issuedAt: now,
    expiresAt
  };

  const masterSignature = signDomain(
    'cw:device-delegation:v1',
    certPayload,
    identity.ed25519SeedHex
  );
  const delegationCert = {
    ...certPayload,
    domain: 'cw:device-delegation:v1',
    masterSignature
  };

  const publicDeviceRecord = {
    deviceId: certPayload.deviceId,
    deviceEd25519Pub: deviceEd.publicKeyHex,
    deviceX25519Pub: deviceX.publicKeyHex,
    scopes: [...scopes],
    issuedAt: now,
    expiresAt,
    delegationCert
  };

  if (Array.isArray(identity.devices)) {
    const idx = identity.devices.findIndex((d) => d.deviceId === certPayload.deviceId);
    if (idx >= 0) {
      identity.devices[idx] = publicDeviceRecord;
    } else {
      identity.devices.push(publicDeviceRecord);
    }
  }

  return {
    deviceId: certPayload.deviceId,
    memberId: identity.id,
    deviceEd25519Pub: deviceEd.publicKeyHex,
    deviceEd25519SeedHex: deviceEd.seedHex,
    deviceX25519Pub: deviceX.publicKeyHex,
    deviceX25519Priv: deviceX.privateKeyHex,
    scopes: [...scopes],
    issuedAt: now,
    expiresAt,
    delegationCert
  };
}

/**
 * Create a master-signed device revocation certificate.
 */
function revokeDeviceSubkey(
  identity,
  { deviceId, reason = 'revoked', now = Math.floor(Date.now() / 1000) }
) {
  if (!identity || !identity.ed25519SeedHex || !identity.ed25519Pub || !identity.id) {
    throw new TypeError('Valid member identity with master signing key is required');
  }
  if (typeof deviceId !== 'string' || deviceId.trim().length === 0) {
    throw new TypeError('deviceId must be a non-empty string');
  }

  const revPayload = {
    memberId: identity.id,
    masterEd25519Pub: identity.ed25519Pub,
    deviceId: deviceId.trim(),
    reason: String(reason || 'revoked'),
    revokedAt: now
  };
  const masterSignature = signDomain(
    'cw:device-revocation:v1',
    revPayload,
    identity.ed25519SeedHex
  );

  return {
    ...revPayload,
    domain: 'cw:device-revocation:v1',
    masterSignature
  };
}

/**
 * Verify a device-signed action against master delegation, expiry, revocations and scope.
 */
function verifyDeviceAction({
  masterEd25519Pub,
  delegationCert,
  revocations = [],
  domain,
  payload,
  signature,
  requiredScope,
  now = Math.floor(Date.now() / 1000)
}) {
  if (!delegationCert || typeof delegationCert !== 'object') {
    return false;
  }
  if (delegationCert.masterEd25519Pub !== masterEd25519Pub) {
    return false;
  }

  const certPayload = {
    memberId: delegationCert.memberId,
    masterEd25519Pub: delegationCert.masterEd25519Pub,
    deviceId: delegationCert.deviceId,
    deviceEd25519Pub: delegationCert.deviceEd25519Pub,
    deviceX25519Pub: delegationCert.deviceX25519Pub,
    scopes: delegationCert.scopes,
    issuedAt: delegationCert.issuedAt,
    expiresAt: delegationCert.expiresAt
  };

  if (
    !verifyDomain(
      'cw:device-delegation:v1',
      certPayload,
      delegationCert.masterSignature,
      masterEd25519Pub
    )
  ) {
    return false;
  }

  if (
    typeof delegationCert.expiresAt !== 'number' ||
    typeof delegationCert.issuedAt !== 'number' ||
    now < delegationCert.issuedAt ||
    now >= delegationCert.expiresAt
  ) {
    return false;
  }

  if (Array.isArray(revocations)) {
    for (const rev of revocations) {
      if (!rev || rev.deviceId !== delegationCert.deviceId) {
        continue;
      }
      if (rev.masterEd25519Pub !== masterEd25519Pub) {
        continue;
      }
      const revPayload = {
        memberId: rev.memberId,
        masterEd25519Pub: rev.masterEd25519Pub,
        deviceId: rev.deviceId,
        reason: rev.reason,
        revokedAt: rev.revokedAt
      };
      const revValid = verifyDomain(
        'cw:device-revocation:v1',
        revPayload,
        rev.masterSignature,
        masterEd25519Pub
      );
      if (revValid && typeof rev.revokedAt === 'number' && rev.revokedAt <= now) {
        return false;
      }
    }
  }

  if (requiredScope) {
    const scopes = delegationCert.scopes;
    if (!Array.isArray(scopes) || (!scopes.includes('*') && !scopes.includes(requiredScope))) {
      return false;
    }
  }

  return verifyDomain(domain, payload, signature, delegationCert.deviceEd25519Pub);
}

/**
 * Derive an unlinkable deterministic Ed25519 persona keypair for a specific domain and index.
 */
function derivePersona(masterSeedHex, personaDomain, index = 0) {
  const masterBuf = toExactBuffer(masterSeedHex, 32, 'masterSeedHex');
  if (typeof personaDomain !== 'string' || personaDomain.trim().length === 0) {
    throw new TypeError('personaDomain must be a non-empty string');
  }
  if (!Number.isInteger(index) || index < 0) {
    throw new RangeError('index must be a non-negative integer');
  }

  const info = Buffer.from(`cw:persona:v1|${personaDomain}|${index}`, 'utf8');
  const seed = Buffer.from(crypto.hkdfSync('sha256', masterBuf, Buffer.alloc(0), info, 32));
  const kp = ed25519KeypairFromSeed(seed);
  const personaId = sha256Hex(Buffer.from(kp.publicKeyHex, 'hex')).slice(0, 16);

  return {
    personaId,
    domain: personaDomain,
    index,
    ed25519Pub: kp.publicKeyHex,
    ed25519SeedHex: kp.seedHex
  };
}

/**
 * Sign a payload using a derived persona keypair.
 */
function signWithPersona(persona, payload) {
  if (!persona || !persona.domain || !persona.ed25519SeedHex) {
    throw new TypeError('Valid persona object with domain and ed25519SeedHex is required');
  }
  return signDomain(`cw:persona-msg:v1:${persona.domain}`, payload, persona.ed25519SeedHex);
}

/**
 * Verify a signature produced by signWithPersona against a persona public key and domain.
 */
function verifyPersonaSignature(personaPub, domain, payload, signature) {
  if (typeof domain !== 'string' || domain.length === 0) {
    return false;
  }
  return verifyDomain(`cw:persona-msg:v1:${domain}`, payload, signature, personaPub);
}

/**
 * Export a portable encrypted identity bundle using scrypt + ChaCha20-Poly1305.
 */
function exportPortableIdentityBundle(identity, passphrase) {
  if (!identity || !identity.masterSeedHex || !identity.id) {
    throw new TypeError('Valid member identity is required');
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new TypeError('passphrase must be a non-empty string');
  }

  const salt = crypto.randomBytes(16);
  const nonce = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, SCRYPT_PARAMS);

  const header = {
    version: BUNDLE_VERSION,
    id: identity.id,
    label: identity.label,
    ed25519Pub: identity.ed25519Pub,
    x25519Pub: identity.x25519Pub,
    kdf: {
      name: 'scrypt',
      ...SCRYPT_PARAMS,
      saltHex: salt.toString('hex')
    },
    cipher: {
      name: 'chacha20-poly1305',
      nonceHex: nonce.toString('hex')
    }
  };

  const aadBuf = Buffer.from(canonicalJson(header), 'utf8');
  const plaintextBuf = Buffer.from(canonicalJson(identity), 'utf8');
  const sealedBuf = chacha20Poly1305Seal(key, nonce, plaintextBuf, aadBuf);

  return {
    ...header,
    ciphertextHex: sealedBuf.toString('hex')
  };
}

/**
 * Import and decrypt a portable identity bundle with the user's passphrase.
 */
function importPortableIdentityBundle(bundleInput, passphrase) {
  const bundle = typeof bundleInput === 'string' ? JSON.parse(bundleInput) : bundleInput;
  if (!bundle || typeof bundle !== 'object' || bundle.version !== BUNDLE_VERSION) {
    throw new TypeError('Invalid or unsupported portable identity bundle');
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new TypeError('passphrase must be a non-empty string');
  }
  if (!bundle.kdf || bundle.kdf.name !== 'scrypt' || !bundle.cipher || bundle.cipher.name !== 'chacha20-poly1305') {
    throw new TypeError('Unsupported bundle KDF or cipher parameters');
  }

  const salt = toExactBuffer(bundle.kdf.saltHex, 16, 'kdf.saltHex');
  const nonce = toExactBuffer(bundle.cipher.nonceHex, 12, 'cipher.nonceHex');
  const key = crypto.scryptSync(passphrase, salt, 32, {
    N: bundle.kdf.N,
    r: bundle.kdf.r,
    p: bundle.kdf.p
  });

  const header = {
    version: bundle.version,
    id: bundle.id,
    label: bundle.label,
    ed25519Pub: bundle.ed25519Pub,
    x25519Pub: bundle.x25519Pub,
    kdf: bundle.kdf,
    cipher: bundle.cipher
  };

  const aadBuf = Buffer.from(canonicalJson(header), 'utf8');
  const sealedBuf = toExactBuffer(bundle.ciphertextHex, null, 'ciphertextHex');
  const plaintextBuf = chacha20Poly1305Open(key, nonce, sealedBuf, aadBuf);
  const restored = JSON.parse(plaintextBuf.toString('utf8'));

  if (!restored || restored.id !== bundle.id || restored.ed25519Pub !== bundle.ed25519Pub) {
    throw new Error('Decrypted identity bundle integrity check failed');
  }

  return restored;
}

module.exports = {
  createMemberIdentity,
  publicIdentityView,
  delegateDeviceSubkey,
  revokeDeviceSubkey,
  verifyDeviceAction,
  derivePersona,
  signWithPersona,
  verifyPersonaSignature,
  exportPortableIdentityBundle,
  importPortableIdentityBundle
};
