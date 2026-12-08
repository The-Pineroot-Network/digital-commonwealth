'use strict'

const crypto = require('node:crypto')
const net = require('node:net')

// RFC 8410 Ed25519 SPKI DER prefix (12 bytes) before the raw 32-byte key.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

class ContactBundleError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = 'ContactBundleError'
    this.code = code
  }
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonicalValue(value[key])
    }
    return out
  }
  return value
}

function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value))
}

function isHexString(value, expectedBytes = null) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 2 !== 0) return false
  if (!/^[0-9a-fA-F]+$/.test(value)) return false
  if (expectedBytes !== null && value.length !== expectedBytes * 2) return false
  return true
}

function parseNumericEndpoint(endpoint) {
  let host
  let portNum

  if (endpoint && typeof endpoint === 'object' && !Array.isArray(endpoint)) {
    host = endpoint.host
    portNum = endpoint.port
    if (typeof host !== 'string') {
      throw new ContactBundleError('DNS_HOSTNAME_FORBIDDEN', 'Endpoint host must be a numeric IP string')
    }
    const family = net.isIP(host)
    if (family === 0) {
      throw new ContactBundleError('DNS_HOSTNAME_FORBIDDEN', `DNS hostname or non-numeric host forbidden: ${host}`)
    }
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new ContactBundleError('INVALID_ENDPOINT', `Invalid port in endpoint: ${portNum}`)
    }
    const formatted = family === 6 ? `[${host}]:${portNum}` : `${host}:${portNum}`
    return { host, port: portNum, family, formatted }
  }

  if (typeof endpoint !== 'string') {
    throw new ContactBundleError('INVALID_ENDPOINT', 'Endpoint must be a numeric IP:port string')
  }

  const trimmed = endpoint.trim()
  if (!trimmed) {
    throw new ContactBundleError('INVALID_ENDPOINT', 'Endpoint must not be empty')
  }

  // Bracketed IPv6: [2001:db8::1]:49737
  const v6Match = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed)
  if (v6Match) {
    host = v6Match[1]
    portNum = Number(v6Match[2])
    if (!net.isIPv6(host)) {
      throw new ContactBundleError('DNS_HOSTNAME_FORBIDDEN', `Invalid bracketed IPv6 address: ${host}`)
    }
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new ContactBundleError('INVALID_ENDPOINT', `Invalid port in endpoint: ${trimmed}`)
    }
    return { host, port: portNum, family: 6, formatted: `[${host}]:${portNum}` }
  }

  // IPv4: 198.51.100.12:49737
  const v4Match = /^([^:\[\]]+):(\d+)$/.exec(trimmed)
  if (!v4Match) {
    // Reject URLs, bare hostnames, unbracketed IPv6, etc.
    if (/[a-zA-Z]/.test(trimmed) && !trimmed.startsWith('[')) {
      throw new ContactBundleError('DNS_HOSTNAME_FORBIDDEN', `DNS hostname or URI forbidden: ${trimmed}`)
    }
    throw new ContactBundleError('INVALID_ENDPOINT', `Endpoint must be IPv4:port or [IPv6]:port, got: ${trimmed}`)
  }

  host = v4Match[1]
  portNum = Number(v4Match[2])
  if (!net.isIPv4(host)) {
    throw new ContactBundleError('DNS_HOSTNAME_FORBIDDEN', `DNS hostname or non-numeric host forbidden: ${host}`)
  }
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new ContactBundleError('INVALID_ENDPOINT', `Invalid port in endpoint: ${trimmed}`)
  }

  return { host, port: portNum, family: 4, formatted: `${host}:${portNum}` }
}

function normalizeEndpointList(endpoints, { allowEmpty = false, fieldName = 'endpoints' } = {}) {
  if (!Array.isArray(endpoints)) {
    throw new ContactBundleError('INVALID_ENDPOINT', `${fieldName} must be an array`)
  }
  if (!allowEmpty && endpoints.length === 0) {
    throw new ContactBundleError('MISSING_BOOTSTRAP_ENDPOINTS', `${fieldName} must contain at least one numeric endpoint`)
  }
  return endpoints.map((ep) => parseNumericEndpoint(ep))
}

function ed25519PublicKeyFromHex(pubHex, fieldName = 'publicKey') {
  if (typeof pubHex !== 'string') {
    throw new ContactBundleError('INVALID_KEY', `${fieldName} must be a hex string`)
  }
  const normalized = pubHex.toLowerCase()
  let spkiDer
  if (isHexString(normalized, 32)) {
    spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(normalized, 'hex')])
  } else if (isHexString(normalized, 44) && normalized.startsWith(ED25519_SPKI_PREFIX.toString('hex'))) {
    spkiDer = Buffer.from(normalized, 'hex')
  } else {
    throw new ContactBundleError('INVALID_KEY', `${fieldName} must be a valid 32-byte raw or 44-byte SPKI Ed25519 hex key`)
  }
  try {
    const keyObj = crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' })
    const rawHex = spkiDer.subarray(ED25519_SPKI_PREFIX.length).toString('hex')
    return { keyObj, rawHex }
  } catch (err) {
    throw new ContactBundleError('INVALID_KEY', `Invalid Ed25519 ${fieldName}: ${err.message}`)
  }
}

function ed25519PrivateKeyFromDerHex(privDerHex) {
  if (!isHexString(privDerHex)) {
    throw new ContactBundleError('INVALID_KEY', 'signerPrivDerHex must be a valid hex string')
  }
  try {
    return crypto.createPrivateKey({
      key: Buffer.from(privDerHex, 'hex'),
      format: 'der',
      type: 'pkcs8'
    })
  } catch (err) {
    throw new ContactBundleError('INVALID_KEY', `Invalid Ed25519 PKCS8 private key: ${err.message}`)
  }
}

function generateOperatorSigningKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' })
  const privateKeyDer = privateKey.export({ type: 'pkcs8', format: 'der' })
  const publicKeyHex = publicKeyDer.subarray(ED25519_SPKI_PREFIX.length).toString('hex')
  return {
    publicKeyHex,
    privateKeyDerHex: privateKeyDer.toString('hex'),
    publicKeyDerHex: publicKeyDer.toString('hex')
  }
}

function validateStewardFeeds(stewardFeeds) {
  if (!stewardFeeds || typeof stewardFeeds !== 'object' || Array.isArray(stewardFeeds)) {
    throw new ContactBundleError('INVALID_STEWARD_FEEDS', 'stewardFeeds must be a plain object')
  }
  const normalized = {}
  for (const [stewardId, feedKeyHex] of Object.entries(stewardFeeds)) {
    if (!stewardId || typeof stewardId !== 'string') {
      throw new ContactBundleError('INVALID_STEWARD_FEEDS', 'stewardId must be a non-empty string')
    }
    if (!isHexString(feedKeyHex, 32)) {
      throw new ContactBundleError('INVALID_KEY', `stewardFeeds[${stewardId}] must be a 32-byte hex feed key`)
    }
    normalized[stewardId] = feedKeyHex.toLowerCase()
  }
  return normalized
}

function buildBundlePayload({
  commonwealthId,
  charterPubHex,
  bootstrapEndpoints,
  blindRelayEndpoints = [],
  stewardFeeds = {},
  appDirectoryFeedKey = null,
  issuedAt = Math.floor(Date.now() / 1000),
  signerPubHex
}) {
  if (typeof commonwealthId !== 'string' || !commonwealthId.trim()) {
    throw new ContactBundleError('INVALID_BUNDLE', 'commonwealthId must be a non-empty string')
  }
  ed25519PublicKeyFromHex(charterPubHex, 'charterPubHex')
  const parsedBootstraps = normalizeEndpointList(bootstrapEndpoints, {
    allowEmpty: false,
    fieldName: 'bootstrapEndpoints'
  })
  const parsedRelays = normalizeEndpointList(blindRelayEndpoints, {
    allowEmpty: true,
    fieldName: 'blindRelayEndpoints'
  })
  const normalizedStewardFeeds = validateStewardFeeds(stewardFeeds)

  if (appDirectoryFeedKey !== null && !isHexString(appDirectoryFeedKey, 32)) {
    throw new ContactBundleError('INVALID_KEY', 'appDirectoryFeedKey must be null or a 32-byte hex key')
  }
  if (!Number.isInteger(issuedAt) || issuedAt <= 0) {
    throw new ContactBundleError('INVALID_BUNDLE', 'issuedAt must be a positive integer timestamp')
  }
  const signer = ed25519PublicKeyFromHex(signerPubHex, 'signerPubHex')

  const payload = {
    version: 1,
    commonwealthId,
    charterPubHex: charterPubHex.toLowerCase(),
    bootstrapEndpoints: parsedBootstraps.map((p) => p.formatted),
    blindRelayEndpoints: parsedRelays.map((p) => p.formatted),
    stewardFeeds: normalizedStewardFeeds,
    appDirectoryFeedKey: appDirectoryFeedKey ? appDirectoryFeedKey.toLowerCase() : null,
    issuedAt,
    signerPubHex: signerPubHex.toLowerCase()
  }

  return { payload, parsedBootstraps, parsedRelays, signer }
}

function signatureMessage(payload) {
  return Buffer.from(`commonwealth:contact-bundle:v1\n${canonicalJson(payload)}`, 'utf8')
}

function createContactBundle({
  commonwealthId,
  charterPubHex,
  bootstrapEndpoints,
  blindRelayEndpoints = [],
  stewardFeeds = {},
  appDirectoryFeedKey = null,
  issuedAt = Math.floor(Date.now() / 1000),
  signerPrivDerHex,
  signerPubHex
}) {
  const { payload, signer } = buildBundlePayload({
    commonwealthId,
    charterPubHex,
    bootstrapEndpoints,
    blindRelayEndpoints,
    stewardFeeds,
    appDirectoryFeedKey,
    issuedAt,
    signerPubHex
  })

  const privKeyObj = ed25519PrivateKeyFromDerHex(signerPrivDerHex)
  const derivedPubDer = crypto.createPublicKey(privKeyObj).export({ type: 'spki', format: 'der' })
  const derivedRawHex = derivedPubDer.subarray(ED25519_SPKI_PREFIX.length).toString('hex')
  if (derivedRawHex !== signer.rawHex) {
    throw new ContactBundleError('KEYPAIR_MISMATCH', 'signerPrivDerHex does not match signerPubHex')
  }

  const signatureHex = crypto.sign(null, signatureMessage(payload), privKeyObj).toString('hex')
  return {
    ...payload,
    signatureHex
  }
}

function verifyContactBundle(bundle, expectedSignerPubHex = null) {
  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    throw new ContactBundleError('INVALID_BUNDLE', 'Contact bundle must be an object')
  }
  if (bundle.version !== 1) {
    throw new ContactBundleError('UNSUPPORTED_VERSION', `Unsupported contact bundle version: ${bundle.version}`)
  }
  if (!isHexString(bundle.signatureHex, 64)) {
    throw new ContactBundleError('INVALID_SIGNATURE', 'Missing or malformed Ed25519 signatureHex')
  }

  const { payload, parsedBootstraps, parsedRelays, signer } = buildBundlePayload({
    commonwealthId: bundle.commonwealthId,
    charterPubHex: bundle.charterPubHex,
    bootstrapEndpoints: bundle.bootstrapEndpoints,
    blindRelayEndpoints: bundle.blindRelayEndpoints ?? [],
    stewardFeeds: bundle.stewardFeeds ?? {},
    appDirectoryFeedKey: bundle.appDirectoryFeedKey ?? null,
    issuedAt: bundle.issuedAt,
    signerPubHex: bundle.signerPubHex
  })

  if (expectedSignerPubHex !== null && expectedSignerPubHex !== undefined) {
    const expected = ed25519PublicKeyFromHex(expectedSignerPubHex, 'expectedSignerPubHex')
    if (expected.rawHex !== signer.rawHex) {
      throw new ContactBundleError('UNTRUSTED_SIGNER', 'Contact bundle signer does not match expectedSignerPubHex')
    }
  }

  const ok = crypto.verify(
    null,
    signatureMessage(payload),
    signer.keyObj,
    Buffer.from(bundle.signatureHex, 'hex')
  )
  if (!ok) {
    throw new ContactBundleError('INVALID_SIGNATURE', 'Contact bundle Ed25519 signature verification failed')
  }

  return {
    valid: true,
    ...payload,
    parsedBootstraps: parsedBootstraps.map(({ host, port }) => ({ host, port })),
    parsedRelays: parsedRelays.map(({ host, port }) => ({ host, port })),
    signatureHex: bundle.signatureHex.toLowerCase()
  }
}

module.exports = {
  ContactBundleError,
  canonicalJson,
  parseNumericEndpoint,
  generateOperatorSigningKeypair,
  createContactBundle,
  verifyContactBundle
}
