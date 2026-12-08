'use strict'

const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const crypto = require('node:crypto')
const dns = require('node:dns/promises')
const { mkdir, mkdtemp, readdir, readFile, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const Hypercore = require('hypercore')
const HyperDHT = require('hyperdht')
const Hyperswarm = require('hyperswarm')

// SECTION: custom-identity-and-crypto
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

function sha256Hex(value) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(canonicalJson(value), 'utf8')
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function generateIdentityProfile(label) {
  const ed = crypto.generateKeyPairSync('ed25519')
  const x = crypto.generateKeyPairSync('x25519')
  const edPubDer = ed.publicKey.export({ type: 'spki', format: 'der' }).toString('hex')
  const edPrivDer = ed.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('hex')
  const xPubDer = x.publicKey.export({ type: 'spki', format: 'der' }).toString('hex')
  const xPrivDer = x.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('hex')
  const id = crypto.createHash('sha256').update(Buffer.from(edPubDer, 'hex')).digest('hex').slice(0, 16)
  return {
    label,
    id,
    ed25519Pub: edPubDer,
    ed25519Priv: edPrivDer,
    x25519Pub: xPubDer,
    x25519Priv: xPrivDer
  }
}

function publicIdentityView(profile) {
  return {
    label: profile.label,
    id: profile.id,
    ed25519Pub: profile.ed25519Pub,
    x25519Pub: profile.x25519Pub
  }
}

function signDomainPayload(domain, payload, ed25519PrivHex) {
  const privateKey = crypto.createPrivateKey({
    key: Buffer.from(ed25519PrivHex, 'hex'),
    format: 'der',
    type: 'pkcs8'
  })
  const message = Buffer.from(`${domain}\n${canonicalJson(payload)}`, 'utf8')
  return crypto.sign(null, message, privateKey).toString('hex')
}

function verifyDomainPayload(domain, payload, signatureHex, ed25519PubHex) {
  const publicKey = crypto.createPublicKey({
    key: Buffer.from(ed25519PubHex, 'hex'),
    format: 'der',
    type: 'spki'
  })
  const message = Buffer.from(`${domain}\n${canonicalJson(payload)}`, 'utf8')
  return crypto.verify(null, message, publicKey, Buffer.from(signatureHex, 'hex'))
}

function encryptEnvelope({ senderProfile, recipientPublic, plaintext, runId }) {
  const innerPayload = {
    runId,
    senderId: senderProfile.id,
    recipientId: recipientPublic.id,
    body: plaintext
  }
  const innerSignature = signDomainPayload('commonwealth-hello:e2ee-inner:v1', innerPayload, senderProfile.ed25519Priv)
  const innerBytes = Buffer.from(canonicalJson({ payload: innerPayload, signature: innerSignature }), 'utf8')

  const eph = crypto.generateKeyPairSync('x25519')
  const ephPubHex = eph.publicKey.export({ type: 'spki', format: 'der' }).toString('hex')
  const recipientXPub = crypto.createPublicKey({
    key: Buffer.from(recipientPublic.x25519Pub, 'hex'),
    format: 'der',
    type: 'spki'
  })
  const sharedSecret = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: recipientXPub })
  const salt = crypto.randomBytes(16)
  const info = Buffer.from(`commonwealth-hello-e2ee-v1|${senderProfile.id}|${recipientPublic.id}`, 'utf8')
  const symKey = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, info, 32))
  const iv = crypto.randomBytes(12)
  const header = {
    version: 1,
    alg: 'x25519-hkdf-sha256-chacha20-poly1305',
    senderId: senderProfile.id,
    senderEd25519Pub: senderProfile.ed25519Pub,
    recipientId: recipientPublic.id,
    ephemeralX25519Pub: ephPubHex
  }
  const aad = Buffer.from(canonicalJson(header), 'utf8')
  const cipher = crypto.createCipheriv('chacha20-poly1305', symKey, iv, { authTagLength: 16 })
  cipher.setAAD(aad, { plaintextLength: innerBytes.length })
  const ciphertext = Buffer.concat([cipher.update(innerBytes), cipher.final()])
  const authTag = cipher.getAuthTag()

  const sealed = {
    ...header,
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    ciphertext: ciphertext.toString('hex')
  }
  const signature = signDomainPayload('commonwealth-hello:e2ee-envelope:v1', sealed, senderProfile.ed25519Priv)
  return { ...sealed, signature }
}

function decryptEnvelope(envelope, recipientProfile, expectedSenderEd25519Pub) {
  const { signature, ...sealed } = envelope
  const outerValid = verifyDomainPayload(
    'commonwealth-hello:e2ee-envelope:v1',
    sealed,
    signature,
    expectedSenderEd25519Pub
  )
  if (!outerValid) throw new Error('OUTER_SIGNATURE_INVALID')

  const ephPub = crypto.createPublicKey({
    key: Buffer.from(sealed.ephemeralX25519Pub, 'hex'),
    format: 'der',
    type: 'spki'
  })
  const recipientXPriv = crypto.createPrivateKey({
    key: Buffer.from(recipientProfile.x25519Priv, 'hex'),
    format: 'der',
    type: 'pkcs8'
  })
  const sharedSecret = crypto.diffieHellman({ privateKey: recipientXPriv, publicKey: ephPub })
  const info = Buffer.from(`commonwealth-hello-e2ee-v1|${sealed.senderId}|${sealed.recipientId}`, 'utf8')
  const symKey = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, Buffer.from(sealed.salt, 'hex'), info, 32)
  )
  const header = {
    version: sealed.version,
    alg: sealed.alg,
    senderId: sealed.senderId,
    senderEd25519Pub: sealed.senderEd25519Pub,
    recipientId: sealed.recipientId,
    ephemeralX25519Pub: sealed.ephemeralX25519Pub
  }
  const aad = Buffer.from(canonicalJson(header), 'utf8')
  const ciphertext = Buffer.from(sealed.ciphertext, 'hex')
  const decipher = crypto.createDecipheriv('chacha20-poly1305', symKey, Buffer.from(sealed.iv, 'hex'), {
    authTagLength: 16
  })
  decipher.setAuthTag(Buffer.from(sealed.authTag, 'hex'))
  decipher.setAAD(aad, { plaintextLength: ciphertext.length })
  const innerBytes = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  const inner = JSON.parse(innerBytes.toString('utf8'))
  const innerValid = verifyDomainPayload(
    'commonwealth-hello:e2ee-inner:v1',
    inner.payload,
    inner.signature,
    expectedSenderEd25519Pub
  )
  if (!innerValid) throw new Error('INNER_SIGNATURE_INVALID')
  return { outerValid, innerValid, payload: inner.payload }
}
// END SECTION: custom-identity-and-crypto

// SECTION: custom-governance-and-authz
function buildGenesisCharter(charterId, stewards, threshold = 2) {
  assert(stewards.length >= threshold && threshold >= 2, 'charter requires multi-steward threshold >= 2')
  const sorted = [...stewards]
    .map(s => ({ id: s.id, label: s.label, ed25519Pub: s.ed25519Pub, authorityFeedKey: s.authorityFeedKey }))
    .sort((a, b) => a.id.localeCompare(b.id))
  const charter = { charterId, threshold, stewards: sorted }
  return { charter, charterHash: sha256Hex(charter) }
}

function signGenesisCharter(charter, stewardProfile) {
  return signDomainPayload('commonwealth-hello:charter:v2', charter, stewardProfile.ed25519Priv)
}

function verifyGenesisCharter(charterBundle) {
  const { charter, signatures } = charterBundle
  assert(charter && Array.isArray(charter.stewards), 'missing charter stewards')
  assert(charter.threshold >= 2 && charter.stewards.length >= charter.threshold, 'invalid charter threshold')
  const stewardIds = new Set()
  for (const steward of charter.stewards) {
    assert(!stewardIds.has(steward.id), `duplicate steward ${steward.id}`)
    stewardIds.add(steward.id)
    const sig = signatures?.[steward.id]
    assert(sig, `missing genesis signature for steward ${steward.id}`)
    assert.equal(
      verifyDomainPayload('commonwealth-hello:charter:v2', charter, sig, steward.ed25519Pub),
      true,
      `invalid genesis signature for steward ${steward.id}`
    )
  }
  return { charter, charterHash: sha256Hex(charter) }
}

function createSignedAuthorityEndorsement(feedSeq, actionSeq, charterHash, kind, body, stewardProfile) {
  const action = { charterHash, actionSeq, kind, body }
  const endorsementPayload = { feedSeq, stewardId: stewardProfile.id, action }
  const signature = signDomainPayload(
    'commonwealth-hello:authority-endorsement:v2',
    endorsementPayload,
    stewardProfile.ed25519Priv
  )
  return { ...endorsementPayload, signature }
}

function reduceFederatedAuthorityState(charterBundle, recordsBySteward) {
  const { charter, charterHash } = verifyGenesisCharter(charterBundle)
  const stewardsById = new Map(charter.stewards.map(s => [s.id, s]))
  const byActionSeq = new Map()

  for (const steward of charter.stewards) {
    const records = recordsBySteward.get(steward.id) || []
    for (let index = 0; index < records.length; index++) {
      const rec = records[index]
      assert.equal(rec.feedSeq, index, `authority feedSeq mismatch for ${steward.id} at ${index}`)
      assert.equal(rec.stewardId, steward.id, `stewardId mismatch at ${steward.id}:${index}`)
      assert.equal(rec.action?.charterHash, charterHash, `charterHash mismatch at ${steward.id}:${index}`)
      assert.equal(
        verifyDomainPayload(
          'commonwealth-hello:authority-endorsement:v2',
          { feedSeq: rec.feedSeq, stewardId: rec.stewardId, action: rec.action },
          rec.signature,
          steward.ed25519Pub
        ),
        true,
        `invalid steward signature at ${steward.id}:${index}`
      )
      assert(stewardsById.has(rec.stewardId), `unknown steward ${rec.stewardId}`)
      const actionHash = sha256Hex(rec.action)
      if (!byActionSeq.has(rec.action.actionSeq)) byActionSeq.set(rec.action.actionSeq, new Map())
      const variants = byActionSeq.get(rec.action.actionSeq)
      if (!variants.has(actionHash)) {
        variants.set(actionHash, { action: rec.action, signers: new Set() })
      }
      variants.get(actionHash).signers.add(rec.stewardId)
    }
  }

  const members = new Map()
  const capabilities = new Map()
  const enactedActions = []
  let nextSeq = 0
  while (byActionSeq.has(nextSeq)) {
    const quorumVariants = [...byActionSeq.get(nextSeq).values()].filter(
      v => v.signers.size >= charter.threshold
    )
    if (quorumVariants.length === 0) break
    assert.equal(quorumVariants.length, 1, `conflicting quorum variants at actionSeq ${nextSeq}`)
    const { action, signers } = quorumVariants[0]
    const { kind, body } = action
    if (kind === 'ADMIT_MEMBER') {
      members.set(body.member.id, {
        ...body.member,
        invitationId: body.invitationId,
        admitted: true,
        revoked: false
      })
      if (!capabilities.has(body.member.id)) capabilities.set(body.member.id, new Map())
    } else if (kind === 'GRANT_CAPABILITY') {
      const grants = capabilities.get(body.memberId)
      assert(grants, `cannot grant capability to unknown member ${body.memberId}`)
      grants.set(body.resource, { granted: true, revoked: false, actions: body.actions })
    } else if (kind === 'REVOKE_CAPABILITY') {
      const grants = capabilities.get(body.memberId)
      assert(grants && grants.has(body.resource), `missing grant to revoke for ${body.resource}`)
      grants.set(body.resource, { ...grants.get(body.resource), revoked: true })
    } else if (kind === 'REVOKE_MEMBER') {
      const member = members.get(body.memberId)
      assert(member, `cannot revoke unknown member ${body.memberId}`)
      member.revoked = true
    } else {
      throw new Error(`Unknown authority action kind: ${kind}`)
    }
    enactedActions.push({ actionSeq: nextSeq, kind, signers: [...signers].sort() })
    nextSeq += 1
  }

  const pendingActions = []
  for (const [actionSeq, variants] of byActionSeq.entries()) {
    if (actionSeq < nextSeq) continue
    for (const { action, signers } of variants.values()) {
      if (signers.size < charter.threshold) {
        pendingActions.push({
          actionSeq,
          kind: action.kind,
          signers: [...signers].sort(),
          threshold: charter.threshold
        })
      }
    }
  }

  return { members, capabilities, enactedActions, pendingActions, charterHash }
}

function createSignedWrite(memberProfile, resource, content, nonce) {
  const payload = { memberId: memberProfile.id, resource, content, nonce }
  const signature = signDomainPayload('commonwealth-hello:write:v1', payload, memberProfile.ed25519Priv)
  return { payload, signature }
}

function authorizeWrite(authorityState, writeEnvelope) {
  const member = authorityState.members.get(writeEnvelope.payload.memberId)
  if (!member || !member.admitted) return { ok: false, code: 'NOT_ADMITTED' }
  const sigValid = verifyDomainPayload(
    'commonwealth-hello:write:v1',
    writeEnvelope.payload,
    writeEnvelope.signature,
    member.ed25519Pub
  )
  if (!sigValid) return { ok: false, code: 'INVALID_SIGNATURE' }
  if (member.revoked) return { ok: false, code: 'MEMBERSHIP_REVOKED' }
  const cap = authorityState.capabilities.get(member.id)?.get(writeEnvelope.payload.resource)
  if (!cap || !cap.granted) return { ok: false, code: 'CAPABILITY_DENIED' }
  if (cap.revoked) return { ok: false, code: 'CAPABILITY_REVOKED' }
  return { ok: true, memberEd25519Pub: member.ed25519Pub }
}
// END SECTION: custom-governance-and-authz

// SECTION: holepunch-transport-and-replication
function handleRpcStream(socket, handler) {
  let buffer = ''
  let handled = false
  socket.setEncoding('utf8')
  socket.on('data', async chunk => {
    if (handled) return
    buffer += chunk
    const nl = buffer.indexOf('\n')
    if (nl === -1) return
    handled = true
    const line = buffer.slice(0, nl)
    try {
      const req = JSON.parse(line)
      const res = await handler(req)
      socket.write(`${JSON.stringify(res)}\n`)
    } catch (error) {
      socket.write(`${JSON.stringify({ ok: false, code: 'RPC_ERROR', message: error.message })}\n`)
    } finally {
      socket.end()
    }
  })
  socket.on('error', () => {})
}

function sendRpc(dht, serverPublicKeyHex, request, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const socket = dht.connect(Buffer.from(serverPublicKeyHex, 'hex'))
    let buffer = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(new Error(`RPC timeout to ${serverPublicKeyHex.slice(0, 12)}`))
    }, timeoutMs)

    socket.setEncoding('utf8')
    socket.on('data', chunk => {
      if (settled) return
      buffer += chunk
      const nl = buffer.indexOf('\n')
      if (nl === -1) return
      settled = true
      clearTimeout(timer)
      try {
        resolve(JSON.parse(buffer.slice(0, nl)))
      } catch (error) {
        reject(error)
      } finally {
        socket.end()
      }
    })
    socket.on('error', error => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    socket.write(`${JSON.stringify(request)}\n`)
  })
}

async function readAllBlocks(core, count, { wait = false, timeout = 15000 } = {}) {
  const items = []
  for (let i = 0; i < count; i++) {
    const buf = await core.get(i, { wait, timeout })
    assert(buf, `missing block ${i} on core`)
    items.push(JSON.parse(buf.toString('utf8')))
  }
  return items
}

async function replicateCoreOverDht(dht, serverPublicKeyHex, storageDir, feedKeyHex, expectedCount) {
  await mkdir(storageDir, { recursive: true })
  const startedEmpty = (await readdir(storageDir)).length === 0
  const core = new Hypercore(storageDir, Buffer.from(feedKeyHex, 'hex'))
  await core.ready()
  const socket = dht.connect(Buffer.from(serverPublicKeyHex, 'hex'))
  const stream = core.replicate(socket)
  const items = await readAllBlocks(core, expectedCount, { wait: true, timeout: 15000 })
  const treeHash = (await core.treeHash(core.length)).toString('hex')
  const remotePublicKey = socket.remotePublicKey ? socket.remotePublicKey.toString('hex') : null
  stream.end()
  socket.end()
  await core.close()
  return { startedEmpty, length: items.length, treeHash, remotePublicKey, items }
}

async function loadOrCreateIdentity(storageDir, label) {
  const file = join(storageDir, 'identity.json')
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    const profile = generateIdentityProfile(label)
    await writeFile(file, JSON.stringify(profile, null, 2), { mode: 0o600 })
    return profile
  }
}

async function runPeerProcess() {
  const role = process.argv[3]
  const state = {
    role,
    storage: null,
    dht: null,
    swarm: null,
    rpcServer: null,
    replicateServer: null,
    ownAuthCore: null,
    authFeeds: new Map(),
    cores: new Map(),
    challenges: new Map(),
    profile: null,
    charterBundle: null,
    charterHash: null,
    authorityState: { members: new Map(), capabilities: new Map(), enactedActions: [], pendingActions: [] }
  }

  async function refreshAuthorityState() {
    if (!state.charterBundle || state.authFeeds.size === 0) return state.authorityState
    const recordsBySteward = new Map()
    for (const [stewardId, feed] of state.authFeeds.entries()) {
      const items = []
      for (let i = 0; i < feed.length; i++) {
        const buf = await feed.get(i, { wait: false })
        if (!buf) break
        items.push(JSON.parse(buf.toString('utf8')))
      }
      recordsBySteward.set(stewardId, items)
    }
    state.authorityState = reduceFederatedAuthorityState(state.charterBundle, recordsBySteward)
    return state.authorityState
  }

  async function handleChallengeOp(operatorName, req) {
    if (req.op === 'request_challenge') {
      const challenge = crypto.randomBytes(32).toString('hex')
      state.challenges.set(req.memberId, challenge)
      return { ok: true, operator: operatorName, challenge }
    }
    if (req.op === 'verify_identity') {
      await refreshAuthorityState()
      const expected = state.challenges.get(req.memberId)
      state.challenges.delete(req.memberId)
      const member = state.authorityState.members.get(req.memberId)
      if (!expected || expected !== req.challenge || !member) {
        return { ok: false, operator: operatorName, code: 'CHALLENGE_INVALID' }
      }
      const verified = verifyDomainPayload(
        'commonwealth-hello:challenge:v1',
        { memberId: req.memberId, challenge: req.challenge },
        req.signature,
        member.ed25519Pub
      )
      return {
        ok: verified,
        operator: operatorName,
        memberId: member.id,
        ed25519Pub: member.ed25519Pub,
        membershipRevoked: member.revoked
      }
    }
    return null
  }

  async function closeNetworkAndCores() {
    if (state.rpcServer) {
      await state.rpcServer.close()
      state.rpcServer = null
    }
    if (state.replicateServer) {
      await state.replicateServer.close()
      state.replicateServer = null
    }
    if (state.swarm) {
      await state.swarm.destroy()
      state.swarm = null
    }
    if (state.dht) {
      await state.dht.destroy()
      state.dht = null
    }
    for (const feed of state.authFeeds.values()) await feed.close()
    state.authFeeds.clear()
    state.ownAuthCore = null
    for (const core of state.cores.values()) await core.close()
    state.cores.clear()
  }

  const handlers = {
    async init(cfg) {
      if (cfg.mode === 'bootstrap') {
        state.dht = HyperDHT.bootstrapper(cfg.port, '127.0.0.1', { host: '127.0.0.1' })
        await state.dht.fullyBootstrapped()
        assert.equal(state.dht.ephemeral, false)
        return { address: state.dht.address() }
      }

      state.storage = cfg.storage
      await mkdir(cfg.storage, { recursive: true })
      const startedEmpty = (await readdir(cfg.storage)).length === 0
      state.profile = await loadOrCreateIdentity(cfg.storage, cfg.label || role)

      state.dht = new HyperDHT({
        host: '127.0.0.1',
        port: [0, 0],
        bootstrap: [cfg.bootstrap],
        ephemeral: true
      })

      if (role === 'alice' || role === 'bob' || role === 'charlie') {
        return {
          startedEmpty,
          address: state.dht.address(),
          dhtPublicKey: state.dht.defaultKeyPair.publicKey.toString('hex'),
          identity: publicIdentityView(state.profile)
        }
      }

      state.swarm = new Hyperswarm({ dht: state.dht })
      const ownAuthCore = new Hypercore(join(cfg.storage, 'authority-core'))
      await ownAuthCore.ready()
      state.ownAuthCore = ownAuthCore
      state.authFeeds.set(state.profile.id, ownAuthCore)

      state.swarm.on('connection', socket => {
        for (const feed of state.authFeeds.values()) feed.replicate(socket)
        for (const core of state.cores.values()) core.replicate(socket)
      })

      if (role === 'operator-a') {
        return {
          startedEmpty,
          address: state.dht.address(),
          dhtPublicKey: state.dht.defaultKeyPair.publicKey.toString('hex'),
          swarmPublicKey: state.swarm.keyPair.publicKey.toString('hex'),
          identity: publicIdentityView(state.profile),
          authorityFeedKey: ownAuthCore.key.toString('hex')
        }
      }

      if (role === 'operator-b') {
        const publicCore = new Hypercore(join(cfg.storage, 'public-state-core'))
        const corrCore = new Hypercore(join(cfg.storage, 'correspondence-core'))
        await Promise.all([publicCore.ready(), corrCore.ready()])
        state.cores.set('publicState', publicCore)
        state.cores.set('correspondence', corrCore)

        const retainedLengths = {
          ownAuthority: ownAuthCore.length,
          publicState: publicCore.length,
          correspondence: corrCore.length
        }

        state.replicateServer = state.dht.createServer(socket => {
          corrCore.replicate(socket)
          publicCore.replicate(socket)
        })
        await state.replicateServer.listen(HyperDHT.keyPair())

        state.rpcServer = state.dht.createServer(socket =>
          handleRpcStream(socket, async req => {
            if (req.op === 'write_state') {
              await refreshAuthorityState()
              const authz = authorizeWrite(state.authorityState, req.envelope)
              if (!authz.ok) return { ok: false, operator: 'operator-b', code: authz.code }
              const seq = publicCore.length
              const record = { seq, acceptedBy: 'operator-b', envelope: req.envelope }
              await publicCore.append(Buffer.from(JSON.stringify(record)))
              return { ok: true, operator: 'operator-b', seq, length: publicCore.length }
            }
            if (req.op === 'submit_correspondence') {
              const seq = corrCore.length
              await corrCore.append(Buffer.from(JSON.stringify(req.envelope)))
              return { ok: true, operator: 'operator-b', seq }
            }
            return (await handleChallengeOp('operator-b', req)) || { ok: false, code: 'UNKNOWN_OP' }
          })
        )
        await state.rpcServer.listen(HyperDHT.keyPair())

        return {
          startedEmpty,
          retainedLengths,
          address: state.dht.address(),
          dhtPublicKey: state.dht.defaultKeyPair.publicKey.toString('hex'),
          swarmPublicKey: state.swarm.keyPair.publicKey.toString('hex'),
          rpcPublicKey: state.rpcServer.publicKey.toString('hex'),
          replicatePublicKey: state.replicateServer.publicKey.toString('hex'),
          identity: publicIdentityView(state.profile),
          authorityFeedKey: ownAuthCore.key.toString('hex'),
          publicStateFeedKey: publicCore.key.toString('hex'),
          correspondenceFeedKey: corrCore.key.toString('hex')
        }
      }

      if (role === 'operator-c') {
        const publicReplica = new Hypercore(
          join(cfg.storage, 'public-state-replica'),
          Buffer.from(cfg.publicStateFeedKey, 'hex')
        )
        await publicReplica.ready()
        state.cores.set('publicState', publicReplica)

        const retainedLengths = {
          ownAuthority: ownAuthCore.length,
          publicState: publicReplica.length
        }

        state.replicateServer = state.dht.createServer(socket => {
          publicReplica.replicate(socket)
        })
        await state.replicateServer.listen(HyperDHT.keyPair())

        state.rpcServer = state.dht.createServer(socket =>
          handleRpcStream(socket, async req => {
            if (req.op === 'write_state') {
              await refreshAuthorityState()
              const authz = authorizeWrite(state.authorityState, req.envelope)
              if (!authz.ok) return { ok: false, operator: 'operator-c', code: authz.code }
              return { ok: true, operator: 'operator-c', authorized: true }
            }
            return (await handleChallengeOp('operator-c', req)) || { ok: false, code: 'UNKNOWN_OP' }
          })
        )
        await state.rpcServer.listen(HyperDHT.keyPair())

        return {
          startedEmpty,
          retainedLengths,
          address: state.dht.address(),
          dhtPublicKey: state.dht.defaultKeyPair.publicKey.toString('hex'),
          swarmPublicKey: state.swarm.keyPair.publicKey.toString('hex'),
          rpcPublicKey: state.rpcServer.publicKey.toString('hex'),
          replicatePublicKey: state.replicateServer.publicKey.toString('hex'),
          identity: publicIdentityView(state.profile),
          authorityFeedKey: ownAuthCore.key.toString('hex')
        }
      }

      throw new Error(`Unsupported role: ${role}`)
    },

    async signCharter({ charter }) {
      return {
        stewardId: state.profile.id,
        signature: signGenesisCharter(charter, state.profile)
      }
    },

    async configureFederation({ charterBundle, retiredStewardIds = [] }) {
      const charterFile = join(state.storage, 'charter.json')
      let bundle = charterBundle
      if (bundle) {
        await writeFile(charterFile, JSON.stringify(bundle, null, 2), { mode: 0o600 })
      } else {
        bundle = JSON.parse(await readFile(charterFile, 'utf8'))
      }
      const { charter, charterHash } = verifyGenesisCharter(bundle)
      state.charterBundle = bundle
      state.charterHash = charterHash

      const retiredSet = new Set(retiredStewardIds)
      const retainedAuthorityLengths = {}
      const flushPromises = []

      for (const steward of charter.stewards) {
        let feed = state.authFeeds.get(steward.id)
        if (!feed) {
          feed = new Hypercore(
            join(state.storage, `authority-replica-${steward.id}`),
            Buffer.from(steward.authorityFeedKey, 'hex')
          )
          await feed.ready()
          state.authFeeds.set(steward.id, feed)
        }
        retainedAuthorityLengths[steward.id] = feed.length
        if (steward.id === state.profile.id || retiredSet.has(steward.id)) {
          flushPromises.push(state.swarm.join(feed.discoveryKey, { server: true, client: false }).flushed())
        }
      }

      if (role === 'operator-b') {
        flushPromises.push(
          state.swarm.join(state.cores.get('publicState').discoveryKey, { server: true, client: false }).flushed(),
          state.swarm.join(state.cores.get('correspondence').discoveryKey, { server: true, client: false }).flushed()
        )
      }

      await Promise.all(flushPromises)
      const authState = await refreshAuthorityState()
      return {
        charterHash,
        retainedAuthorityLengths,
        enactedCount: authState.enactedActions.length
      }
    },

    async connectFederation({ retiredStewardIds = [] }) {
      const retiredSet = new Set(retiredStewardIds)
      for (const steward of state.charterBundle.charter.stewards) {
        if (steward.id === state.profile.id || retiredSet.has(steward.id)) continue
        const feed = state.authFeeds.get(steward.id)
        state.swarm.join(feed.discoveryKey, { server: false, client: true })
      }
      if (role === 'operator-c') {
        state.swarm.join(state.cores.get('publicState').discoveryKey, { server: false, client: true })
      }
      await state.swarm.flush()
      return { connected: true }
    },

    async appendAuthority({ actionSeq, kind, body }) {
      const feedSeq = state.ownAuthCore.length
      const record = createSignedAuthorityEndorsement(
        feedSeq,
        actionSeq,
        state.charterHash,
        kind,
        body,
        state.profile
      )
      await state.ownAuthCore.append(Buffer.from(JSON.stringify(record)))
      return {
        stewardId: state.profile.id,
        feedSeq,
        ownFeedLength: state.ownAuthCore.length,
        actionSeq
      }
    },

    async syncAuthorityFeeds({ expectedLengths }) {
      const feeds = {}
      for (const [stewardId, targetLen] of Object.entries(expectedLengths)) {
        const feed = state.authFeeds.get(stewardId)
        assert(feed, `missing authority feed for steward ${stewardId}`)
        if (targetLen > 0) {
          await readAllBlocks(feed, targetLen, { wait: true, timeout: 15000 })
        }
        feeds[stewardId] = {
          length: feed.length,
          treeHash: (await feed.treeHash(feed.length)).toString('hex')
        }
      }
      const authState = await refreshAuthorityState()
      return {
        feeds,
        enactedCount: authState.enactedActions.length,
        pendingCount: authState.pendingActions.length,
        enactedActions: authState.enactedActions,
        pendingActions: authState.pendingActions
      }
    },

    async syncCores({ coreName, expectedLength }) {
      const core = state.cores.get(coreName)
      const items = await readAllBlocks(core, expectedLength, { wait: true, timeout: 15000 })
      if (coreName === 'publicState') {
        await refreshAuthorityState()
        for (const item of items) {
          const member = state.authorityState.members.get(item.envelope.payload.memberId)
          assert(member, 'publicState entry references unknown member')
          assert.equal(
            verifyDomainPayload(
              'commonwealth-hello:write:v1',
              item.envelope.payload,
              item.envelope.signature,
              member.ed25519Pub
            ),
            true,
            'invalid write signature in replicated publicState'
          )
        }
      }
      return { coreName, length: core.length, treeHash: (await core.treeHash(core.length)).toString('hex') }
    },

    async inspectCorrespondence({ seq, forbiddenStrings }) {
      const corrCore = state.cores.get('correspondence')
      const rawBuf = await corrCore.get(seq, { wait: false })
      const rawText = rawBuf.toString('utf8')
      for (const secret of forbiddenStrings) {
        assert.equal(rawText.includes(secret), false, 'plaintext secret appeared in intermediary block')
      }
      const parsed = JSON.parse(rawText)
      let operatorDecryptError = null
      try {
        decryptEnvelope(parsed, state.profile, parsed.senderEd25519Pub)
        throw new Error('Operator unexpectedly decrypted end-to-end correspondence')
      } catch (error) {
        operatorDecryptError = error.message
      }
      return {
        feedSequence: seq,
        rawBlockBytes: rawBuf.length,
        plaintextAbsent: true,
        visibleMetadata: {
          version: parsed.version,
          alg: parsed.alg,
          senderId: parsed.senderId,
          recipientId: parsed.recipientId,
          ciphertextBytes: Buffer.from(parsed.ciphertext, 'hex').length
        },
        operatorDecryptError
      }
    },

    async submitWrite({ rpcPublicKey, resource, content, nonce }) {
      const envelope = createSignedWrite(state.profile, resource, content, nonce)
      return sendRpc(state.dht, rpcPublicKey, { op: 'write_state', envelope })
    },

    async sendEncrypted({ rpcPublicKey, recipientPublic, plaintext, runId }) {
      const envelope = encryptEnvelope({
        senderProfile: state.profile,
        recipientPublic,
        plaintext,
        runId
      })
      return sendRpc(state.dht, rpcPublicKey, { op: 'submit_correspondence', envelope })
    },

    async proveIdentity({ rpcPublicKey }) {
      const { challenge } = await sendRpc(state.dht, rpcPublicKey, {
        op: 'request_challenge',
        memberId: state.profile.id
      })
      const signature = signDomainPayload(
        'commonwealth-hello:challenge:v1',
        { memberId: state.profile.id, challenge },
        state.profile.ed25519Priv
      )
      return sendRpc(state.dht, rpcPublicKey, {
        op: 'verify_identity',
        memberId: state.profile.id,
        challenge,
        signature
      })
    },

    async verifyPublicGreeting({
      replicatePublicKey,
      storage,
      feedKey,
      expectedCount,
      entryIndex = 0,
      expectedContent,
      expectedResource,
      signerEd25519Pub
    }) {
      const rep = await replicateCoreOverDht(state.dht, replicatePublicKey, storage, feedKey, expectedCount)
      const entry = rep.items[entryIndex]
      const sigOk = verifyDomainPayload(
        'commonwealth-hello:write:v1',
        entry.envelope.payload,
        entry.envelope.signature,
        signerEd25519Pub
      )
      assert.equal(sigOk, true)
      assert.equal(entry.envelope.payload.content, expectedContent)
      if (expectedResource) assert.equal(entry.envelope.payload.resource, expectedResource)
      return {
        startedEmpty: rep.startedEmpty,
        length: rep.length,
        treeHash: rep.treeHash,
        connectedPeerKey: rep.remotePublicKey,
        resource: entry.envelope.payload.resource,
        contentMatched: true,
        signatureVerified: sigOk
      }
    },

    async receiveEncrypted({ replicatePublicKey, storage, feedKey, expectedCount, expectedPlaintext, expectedRunId, aliceEd25519Pub }) {
      const rep = await replicateCoreOverDht(state.dht, replicatePublicKey, storage, feedKey, expectedCount)
      const envelope = rep.items[0]
      const decrypted = decryptEnvelope(envelope, state.profile, aliceEd25519Pub)
      assert.equal(decrypted.payload.body, expectedPlaintext)
      assert.equal(decrypted.payload.runId, expectedRunId)
      return {
        startedEmpty: rep.startedEmpty,
        length: rep.length,
        connectedPeerKey: rep.remotePublicKey,
        outerSignatureVerified: decrypted.outerValid,
        innerSignatureVerified: decrypted.innerValid,
        plaintextMatched: true,
        senderId: decrypted.payload.senderId,
        recipientId: decrypted.payload.recipientId
      }
    },

    async shutdown() {
      await closeNetworkAndCores()
      return { stopped: true }
    }
  }

  process.on('message', async msg => {
    try {
      const result = await handlers[msg.cmd](msg.args || {})
      process.send({ id: msg.id, ok: true, result })
    } catch (error) {
      process.send({ id: msg.id, ok: false, error: error.stack || error.message })
    }
  })

  process.once('disconnect', async () => {
    try {
      await closeNetworkAndCores()
    } catch (error) {
      console.error(error)
      process.exitCode = 1
    }
  })
}
// END SECTION: holepunch-transport-and-replication

// SECTION: orchestration-and-assertions
const activeChildren = new Set()

function report(step, details) {
  console.log(JSON.stringify({ step, ...details }))
}

async function checkIsolation() {
  const ip = args => JSON.parse(execFileSync('ip', ['-j', ...args], { encoding: 'utf8' }))
  const links = ip(['link', 'show'])
  assert.deepEqual(links.map(link => link.ifname), ['lo'])
  assert(links[0].flags.includes('UP'), 'loopback must be up')
  assert.deepEqual(ip(['-4', 'route', 'show']), [])
  assert.deepEqual(ip(['-6', 'route', 'show']), [])

  const resolvConf = await readFile('/etc/resolv.conf', 'utf8')
  assert.equal(resolvConf.length, 0, '/etc/resolv.conf must be empty')
  const nsswitch = await readFile('/etc/nsswitch.conf', 'utf8')
  assert.equal(nsswitch.trim(), 'hosts: files', '/etc/nsswitch.conf must restrict hosts to files')

  let dnsLookupError
  await assert.rejects(dns.lookup('example.com'), error => {
    dnsLookupError = error.code
    return ['ENOTFOUND', 'EAI_AGAIN'].includes(dnsLookupError)
  })
  const resolver = new dns.Resolver({ timeout: 500, tries: 1 })
  let dnsResolve4Error
  await assert.rejects(resolver.resolve4('example.com'), error => {
    dnsResolve4Error = error.code
    return ['ECONNREFUSED', 'ETIMEOUT'].includes(dnsResolve4Error)
  })

  report('isolation', {
    interfaces: ['lo'],
    ipv4Routes: 0,
    ipv6Routes: 0,
    resolvConfEmpty: true,
    nsswitchHostsFiles: true,
    dnsLookupError,
    dnsResolve4Error
  })
}

function spawnRole(role) {
  const child = fork(__filename, ['--role', role])
  activeChildren.add(child)
  let seq = 0
  const pending = new Map()
  const exited = new Promise(resolve => {
    child.once('exit', (code, signal) => {
      activeChildren.delete(child)
      for (const [, waiter] of pending) waiter.reject(new Error(`${role} exited unexpectedly`))
      pending.clear()
      resolve({ code, signal })
    })
  })
  child.on('message', msg => {
    const waiter = pending.get(msg.id)
    if (!waiter) return
    pending.delete(msg.id)
    if (msg.ok) waiter.resolve(msg.result)
    else waiter.reject(new Error(`${role} RPC error: ${msg.error}`))
  })
  function call(cmd, args = {}) {
    const id = ++seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`${role}.${cmd} timed out`))
      }, 20000)
      pending.set(id, {
        resolve: res => { clearTimeout(timer); resolve(res) },
        reject: err => { clearTimeout(timer); reject(err) }
      })
      child.send({ id, cmd, args })
    })
  }
  async function stop(signal) {
    if (signal) {
      child.kill(signal)
    } else {
      await call('shutdown')
      child.disconnect()
    }
    const exit = await exited
    assert.deepEqual(exit, { code: signal ? null : 0, signal: signal || null })
    return exit
  }
  return { role, child, call, stop, exited }
}

async function measureCodeSections() {
  const source = await readFile(__filename, 'utf8')
  const lines = source.split('\n')
  const counts = {}
  let current = null
  for (const line of lines) {
    const start = line.match(/^\/\/ SECTION: (.+)$/)
    if (start) {
      current = start[1]
      counts[current] = 0
      continue
    }
    const end = line.match(/^\/\/ END SECTION: (.+)$/)
    if (end) {
      current = null
      continue
    }
    if (current && line.trim().length > 0 && !line.trim().startsWith('//')) {
      counts[current] += 1
    }
  }
  return {
    totalNonEmptyLines: lines.filter(l => l.trim().length > 0 && !l.trim().startsWith('//')).length,
    customIdentityAndCryptoLines: counts['custom-identity-and-crypto'],
    customGovernanceAndAuthzLines: counts['custom-governance-and-authz'],
    totalCustomProtocolLines: counts['custom-identity-and-crypto'] + counts['custom-governance-and-authz'],
    holepunchTransportAndReplicationLines: counts['holepunch-transport-and-replication'],
    orchestrationAndAssertionsLines: counts['orchestration-and-assertions']
  }
}

async function coSignAndSync({ signers, allOperators, actionSeq, kind, body, counts }) {
  for (const { op, stewardId } of signers) {
    await op.call('appendAuthority', { actionSeq, kind, body })
    counts[stewardId] += 1
  }
  const expectedLengths = { ...counts }
  return Promise.all(allOperators.map(op => op.call('syncAuthorityFeeds', { expectedLengths })))
}

async function main() {
  await checkIsolation()
  report('versions', {
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    hypercore: require('hypercore/package.json').version,
    hyperswarm: require('hyperswarm/package.json').version,
    hyperdht: require('hyperdht/package.json').version
  })

  const root = await mkdtemp(join(tmpdir(), 'commonwealth-hello-'))
  const runId = crypto.randomBytes(6).toString('hex')
  try {
    const bootstrapA = spawnRole('bootstrap-a')
    const bootAInfo = await bootstrapA.call('init', { mode: 'bootstrap', port: 49741 })
    assert.equal(bootAInfo.address.host, '127.0.0.1')
    report('bootstrap-a', { address: bootAInfo.address })

    const dirA = join(root, 'operator-a')
    const dirB = join(root, 'operator-b')
    const dirC = join(root, 'operator-c')
    const dirAliceD1 = join(root, 'alice-d1')
    const dirAliceD2 = join(root, 'alice-d2')
    const dirBob = join(root, 'bob')
    const dirCharlie = join(root, 'charlie-d')

    const opA = spawnRole('operator-a')
    const infoA = await opA.call('init', { storage: dirA, bootstrap: bootAInfo.address, label: 'operator-a' })

    const opB = spawnRole('operator-b')
    const infoB = await opB.call('init', { storage: dirB, bootstrap: bootAInfo.address, label: 'operator-b' })

    const opC = spawnRole('operator-c')
    const infoC = await opC.call('init', {
      storage: dirC,
      bootstrap: bootAInfo.address,
      label: 'operator-c',
      publicStateFeedKey: infoB.publicStateFeedKey
    })

    const stewards = [
      { ...infoA.identity, authorityFeedKey: infoA.authorityFeedKey },
      { ...infoB.identity, authorityFeedKey: infoB.authorityFeedKey },
      { ...infoC.identity, authorityFeedKey: infoC.authorityFeedKey }
    ]
    const { charter, charterHash } = buildGenesisCharter(`charter-${runId}`, stewards, 2)
    const charterSigs = await Promise.all([
      opA.call('signCharter', { charter }),
      opB.call('signCharter', { charter }),
      opC.call('signCharter', { charter })
    ])
    const charterBundle = {
      charter,
      signatures: Object.fromEntries(charterSigs.map(s => [s.stewardId, s.signature]))
    }
    const [fedA, fedB, fedC] = await Promise.all([
      opA.call('configureFederation', { charterBundle }),
      opB.call('configureFederation', { charterBundle }),
      opC.call('configureFederation', { charterBundle })
    ])
    await Promise.all([
      opA.call('connectFederation', {}),
      opB.call('connectFederation', {}),
      opC.call('connectFederation', {})
    ])
    assert.equal(fedA.charterHash, charterHash)
    assert.equal(fedB.charterHash, charterHash)
    assert.equal(fedC.charterHash, charterHash)

    const aliceD1 = spawnRole('alice')
    const infoAlice = await aliceD1.call('init', { storage: dirAliceD1, bootstrap: bootAInfo.address, label: 'alice' })

    const bob = spawnRole('bob')
    const infoBob = await bob.call('init', { storage: dirBob, bootstrap: bootAInfo.address, label: 'bob' })

    assert.notEqual(infoA.dhtPublicKey, infoB.dhtPublicKey)
    assert.notEqual(infoB.dhtPublicKey, infoC.dhtPublicKey)
    assert.notEqual(infoA.identity.id, infoB.identity.id)
    assert.notEqual(infoAlice.identity.id, infoBob.identity.id)

    const idA = infoA.identity.id
    const idB = infoB.identity.id
    const idC = infoC.identity.id
    const counts = { [idA]: 0, [idB]: 0, [idC]: 0 }

    report('topology-initialized', {
      charterHash,
      threshold: charter.threshold,
      operatorA: { id: idA, dhtPublicKey: infoA.dhtPublicKey, startedEmpty: infoA.startedEmpty },
      operatorB: { id: idB, dhtPublicKey: infoB.dhtPublicKey, startedEmpty: infoB.startedEmpty },
      operatorC: { id: idC, dhtPublicKey: infoC.dhtPublicKey, startedEmpty: infoC.startedEmpty },
      aliceD1: { id: infoAlice.identity.id, startedEmpty: infoAlice.startedEmpty },
      bob: { id: infoBob.identity.id, startedEmpty: infoBob.startedEmpty }
    })

    // Negative control: founder operator-a alone has no unilateral post-genesis monopoly
    const invitationId = `inv-${runId}`
    await opA.call('appendAuthority', {
      actionSeq: 0,
      kind: 'ADMIT_MEMBER',
      body: { invitationId, member: infoAlice.identity }
    })
    counts[idA] += 1
    const [unilateralB, unilateralC] = await Promise.all([
      opB.call('syncAuthorityFeeds', { expectedLengths: { ...counts } }),
      opC.call('syncAuthorityFeeds', { expectedLengths: { ...counts } })
    ])
    assert.equal(unilateralB.enactedCount, 0)
    assert.equal(unilateralB.pendingCount, 1)
    assert.equal(unilateralC.enactedCount, 0)
    const unilateralWrite = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoB.rpcPublicKey,
      resource: 'resource:alpha',
      content: 'Unilateral founder proposal check',
      nonce: `uni-${runId}`
    })
    assert.deepEqual(unilateralWrite, { ok: false, operator: 'operator-b', code: 'NOT_ADMITTED' })
    report('unilateral-founder-blocked', {
      actionSeq: 0,
      signaturesPresent: 1,
      requiredThreshold: charter.threshold,
      enactedCount: unilateralB.enactedCount,
      pendingCount: unilateralB.pendingCount,
      operatorBRejectCode: unilateralWrite.code
    })

    // 07 & 09: Co-sign Alice admission (A+B) and capability grants (A+B, A+C)
    await coSignAndSync({
      signers: [{ op: opB, stewardId: idB }],
      allOperators: [opA, opB, opC],
      actionSeq: 0,
      kind: 'ADMIT_MEMBER',
      body: { invitationId, member: infoAlice.identity },
      counts
    })
    await coSignAndSync({
      signers: [{ op: opA, stewardId: idA }, { op: opB, stewardId: idB }],
      allOperators: [opA, opB, opC],
      actionSeq: 1,
      kind: 'GRANT_CAPABILITY',
      body: { memberId: infoAlice.identity.id, resource: 'resource:alpha', actions: ['read', 'write'] },
      counts
    })
    const [syncAuthA1, syncAuthB1, syncAuthC1] = await coSignAndSync({
      signers: [{ op: opA, stewardId: idA }, { op: opC, stewardId: idC }],
      allOperators: [opA, opB, opC],
      actionSeq: 2,
      kind: 'GRANT_CAPABILITY',
      body: { memberId: infoAlice.identity.id, resource: 'resource:control', actions: ['read', 'write'] },
      counts
    })
    assert.equal(syncAuthA1.enactedCount, 3)
    assert.equal(syncAuthB1.enactedCount, 3)
    assert.equal(syncAuthC1.enactedCount, 3)
    assert.deepEqual(syncAuthB1.feeds, syncAuthC1.feeds)
    report('governance-admitted', {
      invitationId,
      aliceId: infoAlice.identity.id,
      charterHash,
      enactedCount: syncAuthB1.enactedCount,
      authorityFeedLengths: { ...counts },
      authorityFeeds: syncAuthB1.feeds,
      grantedResources: ['resource:alpha', 'resource:control']
    })

    // 07, 08, 09: Alice publishes signed greeting to resource:alpha via B; C replicates; Bob verifies via C
    const greetingText = `Hello, Commonwealth. run=${runId}`
    const greetingRes = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoB.rpcPublicKey,
      resource: 'resource:alpha',
      content: greetingText,
      nonce: `g-${runId}`
    })
    assert.equal(greetingRes.ok, true)
    assert.equal(greetingRes.seq, 0)

    const syncPubC1 = await opC.call('syncCores', { coreName: 'publicState', expectedLength: 1 })
    const bobGreeting = await bob.call('verifyPublicGreeting', {
      replicatePublicKey: infoC.replicatePublicKey,
      storage: join(dirBob, 'public-state-replica'),
      feedKey: infoB.publicStateFeedKey,
      expectedCount: 1,
      entryIndex: 0,
      expectedContent: greetingText,
      expectedResource: 'resource:alpha',
      signerEd25519Pub: infoAlice.identity.ed25519Pub
    })
    assert.equal(bobGreeting.connectedPeerKey, infoC.replicatePublicKey)
    assert.notEqual(bobGreeting.connectedPeerKey, infoB.replicatePublicKey)
    report('greeting-verified-via-second-node', {
      publishedAt: 'operator-b',
      replicatedAndVerifiedAt: 'operator-c',
      publicStateTreeHash: syncPubC1.treeHash,
      bobReadStartedEmpty: bobGreeting.startedEmpty,
      bobConnectedPeerKey: bobGreeting.connectedPeerKey,
      bobVerifiedSignature: bobGreeting.signatureVerified,
      bobContentMatched: bobGreeting.contentMatched
    })

    // 06: Encrypted correspondence across intermediary operator B
    const secretPayload = `Private Commonwealth dispatch ${runId}:${crypto.randomBytes(8).toString('hex')}`
    const sendEncRes = await aliceD1.call('sendEncrypted', {
      rpcPublicKey: infoB.rpcPublicKey,
      recipientPublic: infoBob.identity,
      plaintext: secretPayload,
      runId
    })
    assert.equal(sendEncRes.ok, true)
    assert.equal(sendEncRes.seq, 0)

    const bInspection = await opB.call('inspectCorrespondence', {
      seq: 0,
      forbiddenStrings: [secretPayload, runId]
    })
    assert.equal(bInspection.plaintextAbsent, true)
    assert.equal(bInspection.visibleMetadata.senderId, infoAlice.identity.id)
    assert.equal(bInspection.visibleMetadata.recipientId, infoBob.identity.id)
    assert.ok(bInspection.operatorDecryptError)

    const bobEncrypted = await bob.call('receiveEncrypted', {
      replicatePublicKey: infoB.replicatePublicKey,
      storage: join(dirBob, 'correspondence-replica'),
      feedKey: infoB.correspondenceFeedKey,
      expectedCount: 1,
      expectedPlaintext: secretPayload,
      expectedRunId: runId,
      aliceEd25519Pub: infoAlice.identity.ed25519Pub
    })
    assert.equal(bobEncrypted.connectedPeerKey, infoB.replicatePublicKey)
    assert.equal(bobEncrypted.outerSignatureVerified, true)
    assert.equal(bobEncrypted.innerSignatureVerified, true)
    assert.equal(bobEncrypted.plaintextMatched, true)
    report('encrypted-correspondence', {
      intermediary: 'operator-b',
      intermediaryInspection: bInspection,
      bobDecryption: bobEncrypted
    })

    // 09: Out-of-scope resource:beta denied at B and C
    const betaAtB = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoB.rpcPublicKey,
      resource: 'resource:beta',
      content: 'Unauthorized resource write',
      nonce: `beta-b-${runId}`
    })
    const betaAtC = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoC.rpcPublicKey,
      resource: 'resource:beta',
      content: 'Unauthorized resource write',
      nonce: `beta-c-${runId}`
    })
    assert.deepEqual(betaAtB, { ok: false, operator: 'operator-b', code: 'CAPABILITY_DENIED' })
    assert.deepEqual(betaAtC, { ok: false, operator: 'operator-c', code: 'CAPABILITY_DENIED' })
    report('out-of-scope-denied', { resource: 'resource:beta', operatorB: betaAtB.code, operatorC: betaAtC.code })

    // 09: Co-sign revoke resource:alpha (A+C); B and C replicate, reject resource:alpha, permit resource:control
    const [, syncAuthB2] = await coSignAndSync({
      signers: [{ op: opA, stewardId: idA }, { op: opC, stewardId: idC }],
      allOperators: [opA, opB, opC],
      actionSeq: 3,
      kind: 'REVOKE_CAPABILITY',
      body: { memberId: infoAlice.identity.id, resource: 'resource:alpha' },
      counts
    })
    assert.equal(syncAuthB2.enactedCount, 4)

    const revokedAlphaAtB = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoB.rpcPublicKey,
      resource: 'resource:alpha',
      content: 'Post-revocation alpha write',
      nonce: `alpha2-b-${runId}`
    })
    const revokedAlphaAtC = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoC.rpcPublicKey,
      resource: 'resource:alpha',
      content: 'Post-revocation alpha write',
      nonce: `alpha2-c-${runId}`
    })
    assert.equal(revokedAlphaAtB.code, 'CAPABILITY_REVOKED')
    assert.equal(revokedAlphaAtC.code, 'CAPABILITY_REVOKED')

    const controlWrite = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoB.rpcPublicKey,
      resource: 'resource:control',
      content: `Control resource update ${runId}`,
      nonce: `ctrl-b-${runId}`
    })
    assert.equal(controlWrite.ok, true)
    assert.equal(controlWrite.seq, 1)
    const controlAtC = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoC.rpcPublicKey,
      resource: 'resource:control',
      content: `Control resource check ${runId}`,
      nonce: `ctrl-c-${runId}`
    })
    assert.deepEqual(controlAtC, { ok: true, operator: 'operator-c', authorized: true })
    const syncPubC2 = await opC.call('syncCores', { coreName: 'publicState', expectedLength: 2 })
    report('capability-revoked', {
      revokedResource: 'resource:alpha',
      enactedCount: syncAuthB2.enactedCount,
      operatorBRejected: revokedAlphaAtB.code,
      operatorCRejected: revokedAlphaAtC.code,
      operatorCPermittedControl: controlAtC.ok,
      controlResourcePermitted: true,
      publicStateLength: syncPubC2.length
    })

    // 07: Co-sign revoke Alice's membership (A+B); C rejects member write while standalone Ed25519 verifies
    const [, , syncAuthC3] = await coSignAndSync({
      signers: [{ op: opA, stewardId: idA }, { op: opB, stewardId: idB }],
      allOperators: [opA, opB, opC],
      actionSeq: 4,
      kind: 'REVOKE_MEMBER',
      body: { memberId: infoAlice.identity.id },
      counts
    })
    assert.equal(syncAuthC3.enactedCount, 5)

    const postRevokeMemberOp = await aliceD1.call('submitWrite', {
      rpcPublicKey: infoC.rpcPublicKey,
      resource: 'resource:control',
      content: 'Post-membership-revocation write',
      nonce: `memrev-${runId}`
    })
    assert.equal(postRevokeMemberOp.code, 'MEMBERSHIP_REVOKED')
    const standaloneProofAtC = await aliceD1.call('proveIdentity', { rpcPublicKey: infoC.rpcPublicKey })
    assert.equal(standaloneProofAtC.ok, true)
    assert.equal(standaloneProofAtC.membershipRevoked, true)
    assert.equal(standaloneProofAtC.ed25519Pub, infoAlice.identity.ed25519Pub)
    report('membership-revoked', {
      enactedCount: syncAuthC3.enactedCount,
      operatorCMemberOpCode: postRevokeMemberOp.code,
      operatorCStandaloneIdentityVerified: standaloneProofAtC.ok,
      membershipRevokedFlag: standaloneProofAtC.membershipRevoked
    })

    // 05: Portable identity (export D1 -> D2, delete D1, kill+delete Founder A, verify on D2 at surviving B)
    await mkdir(dirAliceD2, { recursive: true })
    assert.equal((await readdir(dirAliceD2)).length, 0)
    await writeFile(join(dirAliceD2, 'identity.json'), await readFile(join(dirAliceD1, 'identity.json')), {
      mode: 0o600
    })
    await aliceD1.stop()
    await rm(dirAliceD1, { recursive: true })

    await bob.stop()
    await opC.stop()
    await opB.stop()
    await opA.stop('SIGKILL')
    await rm(dirA, { recursive: true })
    await bootstrapA.stop('SIGKILL')

    const bootstrapB = spawnRole('bootstrap-b')
    const bootBInfo = await bootstrapB.call('init', { mode: 'bootstrap', port: 49742 })

    const survivingB = spawnRole('operator-b')
    const infoSurvivingB = await survivingB.call('init', {
      storage: dirB,
      bootstrap: bootBInfo.address,
      label: 'operator-b'
    })
    const survivingC = spawnRole('operator-c')
    const infoSurvivingC = await survivingC.call('init', {
      storage: dirC,
      bootstrap: bootBInfo.address,
      label: 'operator-c',
      publicStateFeedKey: infoB.publicStateFeedKey
    })
    const [fedSurvivingB, fedSurvivingC] = await Promise.all([
      survivingB.call('configureFederation', { retiredStewardIds: [idA] }),
      survivingC.call('configureFederation', { retiredStewardIds: [idA] })
    ])
    await Promise.all([
      survivingB.call('connectFederation', { retiredStewardIds: [idA] }),
      survivingC.call('connectFederation', { retiredStewardIds: [idA] })
    ])
    assert.equal(infoSurvivingB.startedEmpty, false)
    assert.equal(infoSurvivingB.retainedLengths.publicState, 2)
    assert.equal(infoSurvivingB.retainedLengths.correspondence, 1)
    assert.deepEqual(fedSurvivingB.retainedAuthorityLengths, counts)
    assert.equal(fedSurvivingB.enactedCount, 5)
    assert.equal(infoSurvivingC.startedEmpty, false)
    assert.equal(infoSurvivingC.retainedLengths.publicState, 2)
    assert.deepEqual(fedSurvivingC.retainedAuthorityLengths, counts)
    assert.equal(fedSurvivingC.enactedCount, 5)

    const aliceD2 = spawnRole('alice')
    const infoAliceD2 = await aliceD2.call('init', {
      storage: dirAliceD2,
      bootstrap: bootBInfo.address,
      label: 'alice'
    })
    assert.equal(infoAliceD2.startedEmpty, false)
    assert.equal(infoAliceD2.identity.id, infoAlice.identity.id)
    assert.equal(infoAliceD2.identity.ed25519Pub, infoAlice.identity.ed25519Pub)

    const d2ChallengeProof = await aliceD2.call('proveIdentity', { rpcPublicKey: infoSurvivingB.rpcPublicKey })
    assert.equal(d2ChallengeProof.ok, true)
    assert.equal(d2ChallengeProof.ed25519Pub, infoAlice.identity.ed25519Pub)
    report('portable-identity', {
      d1Deleted: true,
      founderAKilledAndDeleted: true,
      replacementBootstrap: bootBInfo.address,
      survivingOperatorBRetainedLengths: {
        ...infoSurvivingB.retainedLengths,
        federatedAuthority: fedSurvivingB.retainedAuthorityLengths
      },
      aliceD2IdentityId: infoAliceD2.identity.id,
      originalPublicKeyMatched: d2ChallengeProof.ed25519Pub === infoAlice.identity.ed25519Pub,
      survivingOperatorBVerifiedChallenge: d2ChallengeProof.ok
    })

    // 03 & 04: Post-founder admission and write continuity via surviving co-stewards B and C
    const charlie = spawnRole('charlie')
    const infoCharlie = await charlie.call('init', {
      storage: dirCharlie,
      bootstrap: bootBInfo.address,
      label: 'charlie'
    })
    assert.equal(infoCharlie.startedEmpty, true)

    const postFounderInvitationId = `inv-post-${runId}`
    await coSignAndSync({
      signers: [{ op: survivingB, stewardId: idB }, { op: survivingC, stewardId: idC }],
      allOperators: [survivingB, survivingC],
      actionSeq: 5,
      kind: 'ADMIT_MEMBER',
      body: { invitationId: postFounderInvitationId, member: infoCharlie.identity },
      counts
    })
    const [postSyncB, postSyncC] = await coSignAndSync({
      signers: [{ op: survivingB, stewardId: idB }, { op: survivingC, stewardId: idC }],
      allOperators: [survivingB, survivingC],
      actionSeq: 6,
      kind: 'GRANT_CAPABILITY',
      body: { memberId: infoCharlie.identity.id, resource: 'resource:post-founder', actions: ['read', 'write'] },
      counts
    })
    assert.equal(postSyncB.enactedCount, 7)
    assert.equal(postSyncC.enactedCount, 7)
    assert.deepEqual(postSyncB.feeds, postSyncC.feeds)
    const expectedSurvivorSigners = [idB, idC].sort()
    assert.deepEqual(postSyncB.enactedActions[5].signers, expectedSurvivorSigners)
    assert.deepEqual(postSyncB.enactedActions[6].signers, expectedSurvivorSigners)

    const postFounderGreeting = `Hello after founder loss, Commonwealth. run=${runId}`
    const charlieWriteRes = await charlie.call('submitWrite', {
      rpcPublicKey: infoSurvivingB.rpcPublicKey,
      resource: 'resource:post-founder',
      content: postFounderGreeting,
      nonce: `post-${runId}`
    })
    assert.equal(charlieWriteRes.ok, true)
    assert.equal(charlieWriteRes.seq, 2)
    assert.equal(charlieWriteRes.length, 3)

    const syncPubSurvivingC = await survivingC.call('syncCores', { coreName: 'publicState', expectedLength: 3 })
    const bobSurviving = spawnRole('bob')
    await bobSurviving.call('init', {
      storage: dirBob,
      bootstrap: bootBInfo.address,
      label: 'bob'
    })
    const bobVerifiedCharlie = await bobSurviving.call('verifyPublicGreeting', {
      replicatePublicKey: infoSurvivingC.replicatePublicKey,
      storage: join(dirBob, 'post-founder-public-state'),
      feedKey: infoB.publicStateFeedKey,
      expectedCount: 3,
      entryIndex: 2,
      expectedContent: postFounderGreeting,
      expectedResource: 'resource:post-founder',
      signerEd25519Pub: infoCharlie.identity.ed25519Pub
    })
    assert.equal(bobVerifiedCharlie.startedEmpty, true)
    assert.equal(bobVerifiedCharlie.connectedPeerKey, infoSurvivingC.replicatePublicKey)
    assert.equal(bobVerifiedCharlie.signatureVerified, true)
    assert.equal(bobVerifiedCharlie.contentMatched, true)
    assert.equal(bobVerifiedCharlie.resource, 'resource:post-founder')
    report('post-founder-continuity', {
      founderAKilledAndDeleted: true,
      replacementBootstrap: bootBInfo.address,
      charlieStartedEmpty: infoCharlie.startedEmpty,
      charlieId: infoCharlie.identity.id,
      postFounderInvitationId,
      coSigners: expectedSurvivorSigners,
      enactedCount: postSyncB.enactedCount,
      authorityFeedLengths: { ...counts },
      publishedAt: 'operator-b',
      replicatedAndVerifiedAt: 'operator-c',
      publicStateSeq: charlieWriteRes.seq,
      publicStateTreeHash: syncPubSurvivingC.treeHash,
      bobReadStartedEmpty: bobVerifiedCharlie.startedEmpty,
      bobConnectedPeerKey: bobVerifiedCharlie.connectedPeerKey,
      bobVerifiedCharlieSignature: bobVerifiedCharlie.signatureVerified,
      bobContentMatched: bobVerifiedCharlie.contentMatched,
      resource: bobVerifiedCharlie.resource
    })

    await bobSurviving.stop()
    await charlie.stop()
    await aliceD2.stop()
    await survivingC.stop()
    await survivingB.stop()
    await bootstrapB.stop('SIGKILL')

    const metrics = await measureCodeSections()
    report('code-composition-metrics', metrics)
    report('result', {
      testsExercised: ['03', '04', '05', '06', '07', '08', '09'],
      allAssertionsPassed: true,
      customProtocolLines: metrics.totalCustomProtocolLines,
      holepunchWrapperLines: metrics.holepunchTransportAndReplicationLines
    })
  } finally {
    for (const child of activeChildren) child.kill('SIGKILL')
    await rm(root, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--role') {
  runPeerProcess().catch(error => {
    console.error(error)
    process.exit(1)
  })
} else {
  main().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
// END SECTION: orchestration-and-assertions
