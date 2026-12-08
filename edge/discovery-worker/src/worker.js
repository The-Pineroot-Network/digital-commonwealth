const SECURITY_HEADERS = Object.freeze({
  'X-Robots-Tag': 'noindex, noai, noimageai',
  'Cache-Control': 'no-store'
})

const FORBIDDEN_SECRET_PATTERNS = [
  /-----BEGIN/,
  /PRIVATE KEY-----/,
  /"secretKey"/,
  /"privateKey"/,
  /"nsec"/,
  /\bnsec1[0-9a-z]{58}\b/
]

const EXPECTED_BLIND_CIPHER = 'x25519-chacha20-poly1305'
const DEFAULT_TTL_SECONDS = 7 * 86400

/**
 * Reject payloads that look like private keys or plaintext secret exports.
 * @param {string} text
 * @returns {boolean}
 */
export function containsForbiddenSecretMaterial (text) {
  if (typeof text !== 'string' || text.length === 0) return false
  return FORBIDDEN_SECRET_PATTERNS.some((pattern) => pattern.test(text))
}

function isHex (value, length) {
  return typeof value === 'string' && value.length === length && /^[0-9a-f]+$/i.test(value)
}

function isSafeId (value) {
  return typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,128}$/.test(value)
}

function isNonEmptyString (value, maxLength = 256) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength
}

function jsonResponse (data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...extraHeaders
    }
  })
}

function errorResponse (message, status = 400) {
  return jsonResponse({ error: message }, status)
}

function parseJsonBody (rawText) {
  if (containsForbiddenSecretMaterial(rawText)) {
    return { error: 'Payload rejected by zero-plaintext-secret guard' }
  }
  try {
    const parsed = JSON.parse(rawText)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: 'JSON request body must be an object' }
    }
    return { value: parsed }
  } catch {
    return { error: 'Invalid JSON request body' }
  }
}

function decodeBase64 (base64) {
  if (typeof base64 !== 'string' || base64.length === 0) return null
  const normalized = base64.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    return null
  }
  const binary = atob(normalized)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function parseTimestamp (value, fallback) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < 0) return null
  return value
}

async function handleGetContacts (url, env) {
  const operator = url.searchParams.get('operator')
  const charter = url.searchParams.get('charter')

  let query = 'SELECT bundle_id, operator_pubkey, charter_pubkey, endpoints_json, signature_hex, payload_json, published_at FROM contact_bundles'
  const bindings = []
  const clauses = []

  if (operator !== null) {
    if (!isHex(operator, 64)) return errorResponse('Invalid operator pubkey filter', 400)
    clauses.push('operator_pubkey = ?')
    bindings.push(operator.toLowerCase())
  }
  if (charter !== null) {
    if (!isHex(charter, 64)) return errorResponse('Invalid charter pubkey filter', 400)
    clauses.push('charter_pubkey = ?')
    bindings.push(charter.toLowerCase())
  }
  if (clauses.length > 0) {
    query += ` WHERE ${clauses.join(' AND ')}`
  }
  query += ' ORDER BY published_at DESC LIMIT 100'

  const { results } = await env.DB.prepare(query).bind(...bindings).all()
  const contacts = results.map((row) => ({
    bundle_id: row.bundle_id,
    operator_pubkey: row.operator_pubkey,
    charter_pubkey: row.charter_pubkey,
    endpoints: JSON.parse(row.endpoints_json),
    signature_hex: row.signature_hex,
    payload: JSON.parse(row.payload_json),
    published_at: row.published_at
  }))
  return jsonResponse({ contacts })
}

async function handlePostContacts (request, env) {
  const rawText = await request.text()
  const parsed = parseJsonBody(rawText)
  if (parsed.error) return errorResponse(parsed.error, 400)

  const body = parsed.value
  if (!isHex(body.operator_pubkey, 64)) return errorResponse('operator_pubkey must be 64-char hex', 400)
  if (!isHex(body.charter_pubkey, 64)) return errorResponse('charter_pubkey must be 64-char hex', 400)
  if (!Array.isArray(body.endpoints) || body.endpoints.length === 0 || !body.endpoints.every((ep) => isNonEmptyString(ep, 512))) {
    return errorResponse('endpoints must be a non-empty array of strings', 400)
  }
  if (!isHex(body.signature_hex, 128)) return errorResponse('signature_hex must be 128-char hex', 400)

  const operatorPubkey = body.operator_pubkey.toLowerCase()
  const charterPubkey = body.charter_pubkey.toLowerCase()
  const signatureHex = body.signature_hex.toLowerCase()
  const bundleId = body.bundle_id === undefined ? operatorPubkey : body.bundle_id
  if (!isSafeId(bundleId)) return errorResponse('bundle_id contains invalid characters', 400)

  const publishedAt = parseTimestamp(body.published_at, Math.floor(Date.now() / 1000))
  if (publishedAt === null) return errorResponse('published_at must be a non-negative integer', 400)

  const payloadJson = JSON.stringify(body.payload && typeof body.payload === 'object' ? body.payload : body)

  await env.DB.prepare(
    `INSERT INTO contact_bundles (bundle_id, operator_pubkey, charter_pubkey, endpoints_json, signature_hex, payload_json, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(bundle_id) DO UPDATE SET
       operator_pubkey = excluded.operator_pubkey,
       charter_pubkey = excluded.charter_pubkey,
       endpoints_json = excluded.endpoints_json,
       signature_hex = excluded.signature_hex,
       payload_json = excluded.payload_json,
       published_at = excluded.published_at`
  )
    .bind(
      bundleId,
      operatorPubkey,
      charterPubkey,
      JSON.stringify(body.endpoints),
      signatureHex,
      payloadJson,
      publishedAt
    )
    .run()

  return jsonResponse({ ok: true, bundle_id: bundleId, published_at: publishedAt }, 201)
}

async function handleGetManifests (url, env) {
  const appId = url.searchParams.get('app_id')
  let query = 'SELECT manifest_sha256, app_id, version, author_pubkey, bundle_key, signature_hex, published_at FROM app_manifests'
  const bindings = []

  if (appId !== null) {
    if (!isNonEmptyString(appId, 128)) return errorResponse('Invalid app_id filter', 400)
    query += ' WHERE app_id = ?'
    bindings.push(appId)
  }
  query += ' ORDER BY published_at DESC LIMIT 100'

  const { results } = await env.DB.prepare(query).bind(...bindings).all()
  return jsonResponse({ manifests: results })
}

async function handlePostManifests (request, env) {
  const rawText = await request.text()
  const parsed = parseJsonBody(rawText)
  if (parsed.error) return errorResponse(parsed.error, 400)

  const body = parsed.value
  if (!isHex(body.manifest_sha256, 64)) return errorResponse('manifest_sha256 must be 64-char hex', 400)
  if (!isNonEmptyString(body.app_id, 128)) return errorResponse('app_id must be a non-empty string', 400)
  if (!isNonEmptyString(body.version, 64)) return errorResponse('version must be a non-empty string', 400)
  if (!isHex(body.author_pubkey, 64)) return errorResponse('author_pubkey must be 64-char hex', 400)
  if (!isNonEmptyString(body.bundle_key, 256)) return errorResponse('bundle_key must be a non-empty string', 400)
  if (!isHex(body.signature_hex, 128)) return errorResponse('signature_hex must be 128-char hex', 400)

  const publishedAt = parseTimestamp(body.published_at, Math.floor(Date.now() / 1000))
  if (publishedAt === null) return errorResponse('published_at must be a non-negative integer', 400)

  const manifestSha256 = body.manifest_sha256.toLowerCase()
  const authorPubkey = body.author_pubkey.toLowerCase()
  const signatureHex = body.signature_hex.toLowerCase()

  let archiveStored = false
  if (body.archive_base64 !== undefined) {
    const bytes = decodeBase64(body.archive_base64)
    if (bytes === null) return errorResponse('archive_base64 must be valid base64', 400)
    await env.BUNDLES.put(body.bundle_key, bytes, {
      httpMetadata: { contentType: 'application/octet-stream' },
      customMetadata: {
        manifest_sha256: manifestSha256,
        author_pubkey: authorPubkey
      }
    })
    archiveStored = true
  }

  await env.DB.prepare(
    `INSERT INTO app_manifests (manifest_sha256, app_id, version, author_pubkey, bundle_key, signature_hex, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(manifest_sha256) DO UPDATE SET
       app_id = excluded.app_id,
       version = excluded.version,
       author_pubkey = excluded.author_pubkey,
       bundle_key = excluded.bundle_key,
       signature_hex = excluded.signature_hex,
       published_at = excluded.published_at`
  )
    .bind(
      manifestSha256,
      body.app_id,
      body.version,
      authorPubkey,
      body.bundle_key,
      signatureHex,
      publishedAt
    )
    .run()

  return jsonResponse({
    ok: true,
    manifest_sha256: manifestSha256,
    bundle_key: body.bundle_key,
    archive_stored: archiveStored,
    published_at: publishedAt
  }, 201)
}

function isPlaintextJsonBlob (bytes) {
  const text = new TextDecoder().decode(bytes)
  if (containsForbiddenSecretMaterial(text)) return true
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false
  try {
    const parsed = JSON.parse(trimmed)
    return parsed !== null && typeof parsed === 'object'
  } catch {
    return false
  }
}

async function handlePutBlindMirror (envelopeId, url, request, env) {
  if (!isSafeId(envelopeId)) return errorResponse('Invalid envelopeId', 400)

  const cipherHeader = (request.headers.get('x-commonwealth-cipher') || '').toLowerCase()
  if (cipherHeader !== EXPECTED_BLIND_CIPHER) {
    return errorResponse('x-commonwealth-cipher must be x25519-chacha20-poly1305', 400)
  }

  const recipientRaw = request.headers.get('x-commonwealth-recipient') || url.searchParams.get('recipient')
  if (!isHex(recipientRaw, 64)) {
    return errorResponse('Recipient routing hash must be 64-char hex', 400)
  }
  const recipientHash = recipientRaw.toLowerCase()

  const rawBytes = new Uint8Array(await request.arrayBuffer())
  if (rawBytes.byteLength === 0) {
    return errorResponse('Blind mirror ciphertext body must not be empty', 400)
  }
  if (isPlaintextJsonBlob(rawBytes)) {
    return errorResponse('Blind mirror body must be opaque ciphertext, not plaintext JSON or key material', 400)
  }

  const createdAt = Math.floor(Date.now() / 1000)
  const expiresHeader = request.headers.get('x-commonwealth-expires-at')
  let expiresAt = createdAt + DEFAULT_TTL_SECONDS
  if (expiresHeader !== null) {
    const parsedExpires = Number(expiresHeader)
    if (!Number.isInteger(parsedExpires) || parsedExpires <= 0) {
      return errorResponse('x-commonwealth-expires-at must be a positive integer', 400)
    }
    expiresAt = parsedExpires
  }

  const r2ObjectKey = `blind-mirrors/${recipientHash}/${envelopeId}`
  await env.BLIND_MIRRORS.put(r2ObjectKey, rawBytes, {
    httpMetadata: { contentType: 'application/octet-stream' },
    customMetadata: {
      recipient_routing_hash: recipientHash,
      cipher_suite: EXPECTED_BLIND_CIPHER
    }
  })

  await env.DB.prepare(
    `INSERT INTO blind_mirror_pointers (envelope_id, recipient_routing_hash, r2_object_key, cipher_suite, byte_length, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(envelope_id) DO UPDATE SET
       recipient_routing_hash = excluded.recipient_routing_hash,
       r2_object_key = excluded.r2_object_key,
       cipher_suite = excluded.cipher_suite,
       byte_length = excluded.byte_length,
       expires_at = excluded.expires_at,
       created_at = excluded.created_at`
  )
    .bind(
      envelopeId,
      recipientHash,
      r2ObjectKey,
      EXPECTED_BLIND_CIPHER,
      rawBytes.byteLength,
      expiresAt,
      createdAt
    )
    .run()

  return jsonResponse({
    ok: true,
    envelope_id: envelopeId,
    recipient_routing_hash: recipientHash,
    r2_object_key: r2ObjectKey,
    cipher_suite: EXPECTED_BLIND_CIPHER,
    byte_length: rawBytes.byteLength,
    expires_at: expiresAt,
    created_at: createdAt
  }, 201)
}

async function handleListBlindMirrors (url, env) {
  const recipientRaw = url.searchParams.get('recipient')
  if (!isHex(recipientRaw, 64)) {
    return errorResponse('recipient query parameter must be 64-char hex', 400)
  }
  const recipientHash = recipientRaw.toLowerCase()

  const { results } = await env.DB.prepare(
    `SELECT envelope_id, recipient_routing_hash, r2_object_key, cipher_suite, byte_length, expires_at, created_at
     FROM blind_mirror_pointers
     WHERE recipient_routing_hash = ?
     ORDER BY created_at DESC
     LIMIT 100`
  )
    .bind(recipientHash)
    .all()

  return jsonResponse({ recipient_routing_hash: recipientHash, envelopes: results })
}

async function handleGetBlindMirror (envelopeId, env) {
  if (!isSafeId(envelopeId)) return errorResponse('Invalid envelopeId', 400)

  const pointer = await env.DB.prepare(
    `SELECT envelope_id, recipient_routing_hash, r2_object_key, cipher_suite, byte_length, expires_at, created_at
     FROM blind_mirror_pointers
     WHERE envelope_id = ?`
  )
    .bind(envelopeId)
    .first()

  if (!pointer) return errorResponse('Blind mirror envelope not found', 404)

  const object = await env.BLIND_MIRRORS.get(pointer.r2_object_key)
  if (!object) return errorResponse('Blind mirror blob missing in object storage', 404)

  const payload = await object.arrayBuffer()
  return new Response(payload, {
    status: 200,
    headers: {
      'Content-Type': 'application/octet-stream',
      'x-commonwealth-cipher': pointer.cipher_suite,
      'x-commonwealth-recipient': pointer.recipient_routing_hash,
      ...SECURITY_HEADERS
    }
  })
}

export default {
  async fetch (request, env) {
    const url = new URL(request.url)
    const { pathname } = url
    const method = request.method.toUpperCase()

    if (pathname === '/health') {
      if (method !== 'GET') return errorResponse('Method not allowed', 405)
      return jsonResponse({
        status: 'ok',
        substrate: 'pear-hypercore',
        role: 'replaceable-bootstrap-edge',
        plaintext_secrets_stored: false
      })
    }

    if (pathname === '/v0/contacts') {
      if (method === 'GET') return handleGetContacts(url, env)
      if (method === 'POST') return handlePostContacts(request, env)
      return errorResponse('Method not allowed', 405)
    }

    if (pathname === '/v0/manifests') {
      if (method === 'GET') return handleGetManifests(url, env)
      if (method === 'POST') return handlePostManifests(request, env)
      return errorResponse('Method not allowed', 405)
    }

    if (pathname === '/v0/blind-mirrors') {
      if (method === 'GET') return handleListBlindMirrors(url, env)
      return errorResponse('Method not allowed', 405)
    }

    if (pathname.startsWith('/v0/blind-mirrors/')) {
      const envelopeId = decodeURIComponent(pathname.slice('/v0/blind-mirrors/'.length))
      if (method === 'PUT') return handlePutBlindMirror(envelopeId, url, request, env)
      if (method === 'GET') return handleGetBlindMirror(envelopeId, env)
      return errorResponse('Method not allowed', 405)
    }

    return errorResponse('Not found', 404)
  }
}
