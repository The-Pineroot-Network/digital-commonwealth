import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import worker from '../src/worker.js'

const MIGRATION_PATH = new URL('../migrations/0001_public_index.sql', import.meta.url)

function createD1Adapter (sqliteDb) {
  return {
    prepare (sql) {
      const stmt = sqliteDb.prepare(sql)
      let bound = []
      const prepared = {
        bind (...args) {
          bound = args
          return prepared
        },
        async all () {
          return { results: stmt.all(...bound), success: true }
        },
        async first () {
          return stmt.get(...bound) ?? null
        },
        async run () {
          const info = stmt.run(...bound)
          return { success: true, meta: { changes: info.changes } }
        }
      }
      return prepared
    }
  }
}

function createMemoryR2Bucket () {
  const objects = new Map()
  return {
    async put (key, value, metadata = {}) {
      const bytes = value instanceof Uint8Array
        ? new Uint8Array(value)
        : new TextEncoder().encode(String(value))
      objects.set(key, {
        bytes,
        metadata,
        async arrayBuffer () {
          return bytes.slice().buffer
        }
      })
    },
    async get (key) {
      return objects.get(key) ?? null
    }
  }
}

function createTestEnv () {
  const sqlite = new DatabaseSync(':memory:')
  const migrationSql = readFileSync(MIGRATION_PATH, 'utf8')
  sqlite.exec(migrationSql)
  return {
    sqlite,
    env: {
      DB: createD1Adapter(sqlite),
      BUNDLES: createMemoryR2Bucket(),
      BLIND_MIRRORS: createMemoryR2Bucket()
    }
  }
}

const HEX_64_A = 'a'.repeat(64)
const HEX_64_B = 'b'.repeat(64)
const HEX_64_C = 'c'.repeat(64)
const HEX_128_SIG = 'd'.repeat(128)

test('0001_public_index.sql runs in node:sqlite and /health sets anti-scraping headers', async () => {
  const { sqlite, env } = createTestEnv()
  try {
    const res = await worker.fetch(new Request('https://bootstrap.example/health'), env)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('X-Robots-Tag'), 'noindex, noai, noimageai')
    const body = await res.json()
    assert.deepEqual(body, {
      status: 'ok',
      substrate: 'pear-hypercore',
      role: 'replaceable-bootstrap-edge',
      plaintext_secrets_stored: false
    })
  } finally {
    sqlite.close()
  }
})

test('POST and GET /v0/contacts store signed contact bundles and reject malformed or secret payloads', async () => {
  const { sqlite, env } = createTestEnv()
  try {
    const validBundle = {
      bundle_id: 'steward-node-01',
      operator_pubkey: HEX_64_A,
      charter_pubkey: HEX_64_B,
      endpoints: ['pear://11111111111111111111111111111111', 'hyperswarm://peer-a'],
      signature_hex: HEX_128_SIG,
      published_at: 1796688000
    }

    const postRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validBundle)
      }),
      env
    )
    assert.equal(postRes.status, 201)
    assert.equal(postRes.headers.get('X-Robots-Tag'), 'noindex, noai, noimageai')

    const getRes = await worker.fetch(new Request('https://bootstrap.example/v0/contacts'), env)
    assert.equal(getRes.status, 200)
    const listed = await getRes.json()
    assert.equal(listed.contacts.length, 1)
    assert.equal(listed.contacts[0].bundle_id, 'steward-node-01')
    assert.deepEqual(listed.contacts[0].endpoints, validBundle.endpoints)

    const unsignedRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operator_pubkey: HEX_64_A,
          charter_pubkey: HEX_64_B,
          endpoints: ['pear://test'],
          signature_hex: 'short'
        })
      }),
      env
    )
    assert.equal(unsignedRes.status, 400)

    const secretLeakRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...validBundle, secretKey: 'leaked-value' })
      }),
      env
    )
    assert.equal(secretLeakRes.status, 400)
  } finally {
    sqlite.close()
  }
})

test('POST and GET /v0/manifests index signed release digests and optional R2 archive bytes', async () => {
  const { sqlite, env } = createTestEnv()
  try {
    const manifest = {
      manifest_sha256: HEX_64_C,
      app_id: 'commonwealth-desktop',
      version: '0.1.0',
      author_pubkey: HEX_64_A,
      bundle_key: 'releases/commonwealth-desktop-0.1.0.bundle',
      signature_hex: HEX_128_SIG,
      archive_base64: btoa('git-bundle-bytes'),
      published_at: 1796688100
    }

    const postRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/manifests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(manifest)
      }),
      env
    )
    assert.equal(postRes.status, 201)
    const postBody = await postRes.json()
    assert.equal(postBody.archive_stored, true)

    const storedR2 = await env.BUNDLES.get(manifest.bundle_key)
    assert.ok(storedR2 !== null)
    const storedText = new TextDecoder().decode(await storedR2.arrayBuffer())
    assert.equal(storedText, 'git-bundle-bytes')

    const getRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/manifests?app_id=commonwealth-desktop'),
      env
    )
    assert.equal(getRes.status, 200)
    const listed = await getRes.json()
    assert.equal(listed.manifests.length, 1)
    assert.equal(listed.manifests[0].manifest_sha256, HEX_64_C)
  } finally {
    sqlite.close()
  }
})

test('blind mirror endpoints store ciphertext in R2 + SQLite and reject missing cipher header or leaked secrets', async () => {
  const { sqlite, env } = createTestEnv()
  try {
    const ciphertext = new Uint8Array([0x01, 0x9f, 0x22, 0x84, 0xaa, 0xbb, 0xcc, 0xdd])
    const putRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/blind-mirrors/env-001', {
        method: 'PUT',
        headers: {
          'x-commonwealth-cipher': 'x25519-chacha20-poly1305',
          'x-commonwealth-recipient': HEX_64_B
        },
        body: ciphertext
      }),
      env
    )
    assert.equal(putRes.status, 201)
    const putJson = await putRes.json()
    assert.equal(putJson.byte_length, ciphertext.byteLength)

    const listRes = await worker.fetch(
      new Request(`https://bootstrap.example/v0/blind-mirrors?recipient=${HEX_64_B}`),
      env
    )
    assert.equal(listRes.status, 200)
    const listJson = await listRes.json()
    assert.equal(listJson.envelopes.length, 1)
    assert.equal(listJson.envelopes[0].envelope_id, 'env-001')

    const getRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/blind-mirrors/env-001'),
      env
    )
    assert.equal(getRes.status, 200)
    assert.equal(getRes.headers.get('X-Robots-Tag'), 'noindex, noai, noimageai')
    assert.equal(getRes.headers.get('x-commonwealth-cipher'), 'x25519-chacha20-poly1305')
    const fetchedBytes = new Uint8Array(await getRes.arrayBuffer())
    assert.deepEqual(fetchedBytes, ciphertext)

    const missingCipherRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/blind-mirrors/env-bad-header', {
        method: 'PUT',
        headers: {
          'x-commonwealth-recipient': HEX_64_B
        },
        body: ciphertext
      }),
      env
    )
    assert.equal(missingCipherRes.status, 400)

    const leakedPemRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/blind-mirrors/env-bad-pem', {
        method: 'PUT',
        headers: {
          'x-commonwealth-cipher': 'x25519-chacha20-poly1305',
          'x-commonwealth-recipient': HEX_64_B
        },
        body: '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIE\n-----END PRIVATE KEY-----'
      }),
      env
    )
    assert.equal(leakedPemRes.status, 400)

    const plaintextJsonRes = await worker.fetch(
      new Request('https://bootstrap.example/v0/blind-mirrors/env-bad-json', {
        method: 'PUT',
        headers: {
          'x-commonwealth-cipher': 'x25519-chacha20-poly1305',
          'x-commonwealth-recipient': HEX_64_B
        },
        body: JSON.stringify({ plaintext: 'unencrypted message' })
      }),
      env
    )
    assert.equal(plaintextJsonRes.status, 400)
  } finally {
    sqlite.close()
  }
})
