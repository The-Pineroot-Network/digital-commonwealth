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
function createSignedAuthorityRecord(seq, kind, body, founderProfile) {
  const payload = { seq, kind, body }
  const signature = signDomainPayload('commonwealth-hello:authority:v1', payload, founderProfile.ed25519Priv)
  return { payload, signature }
}

function reduceAuthorityState(records, founderEd25519Pub) {
  const members = new Map()
  const capabilities = new Map()
  for (let index = 0; index < records.length; index++) {
    const record = records[index]
    assert.equal(record.payload.seq, index, `authority seq mismatch at ${index}`)
    assert.equal(
      verifyDomainPayload('commonwealth-hello:authority:v1', record.payload, record.signature, founderEd25519Pub),
      true,
      `invalid founder signature at authority seq ${index}`
    )
    const { kind, body } = record.payload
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
      throw new Error(`Unknown authority record kind: ${kind}`)
    }
  }
  return { members, capabilities }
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
    dht: null,
    swarm: null,
    rpcServer: null,
    replicateServer: null,
    cores: new Map(),
    challenges: new Map(),
    profile: null,
    founderEd25519Pub: null,
    authorityState: { members: new Map(), capabilities: new Map() }
  }

  async function refreshAuthorityState() {
    const authCore = state.cores.get('authority')
    if (!authCore || authCore.length === 0) return state.authorityState
    const records = await readAllBlocks(authCore, authCore.length, { wait: false })
    state.authorityState = reduceAuthorityState(records, state.founderEd25519Pub)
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

      await mkdir(cfg.storage, { recursive: true })
      const startedEmpty = (await readdir(cfg.storage)).length === 0
      state.profile = await loadOrCreateIdentity(cfg.storage, cfg.label || role)
      state.founderEd25519Pub = cfg.founderEd25519Pub || state.profile.ed25519Pub

      state.dht = new HyperDHT({
        host: '127.0.0.1',
        port: [0, 0],
        bootstrap: [cfg.bootstrap],
        ephemeral: true
      })

      if (role === 'alice' || role === 'bob') {
        return {
          startedEmpty,
          address: state.dht.address(),
          dhtPublicKey: state.dht.defaultKeyPair.publicKey.toString('hex'),
          identity: publicIdentityView(state.profile)
        }
      }

      state.swarm = new Hyperswarm({ dht: state.dht })

      if (role === 'operator-a') {
        const authCore = new Hypercore(join(cfg.storage, 'authority-core'))
        await authCore.ready()
        state.cores.set('authority', authCore)
        state.swarm.on('connection', socket => authCore.replicate(socket))
        const disc = state.swarm.join(authCore.discoveryKey, { server: true, client: false })
        assert.equal(await disc.flushed(), true)
        return {
          startedEmpty,
          address: state.dht.address(),
          dhtPublicKey: state.dht.defaultKeyPair.publicKey.toString('hex'),
          swarmPublicKey: state.swarm.keyPair.publicKey.toString('hex'),
          identity: publicIdentityView(state.profile),
          authorityFeedKey: authCore.key.toString('hex')
        }
      }

      if (role === 'operator-b') {
        const authReplica = new Hypercore(
          join(cfg.storage, 'authority-replica'),
          Buffer.from(cfg.authorityFeedKey, 'hex')
        )
        const publicCore = new Hypercore(join(cfg.storage, 'public-state-core'))
        const corrCore = new Hypercore(join(cfg.storage, 'correspondence-core'))
        await Promise.all([authReplica.ready(), publicCore.ready(), corrCore.ready()])
        state.cores.set('authority', authReplica)
        state.cores.set('publicState', publicCore)
        state.cores.set('correspondence', corrCore)

        const retainedLengths = {
          authority: authReplica.length,
          publicState: publicCore.length,
          correspondence: corrCore.length
        }
        if (authReplica.length > 0) await refreshAuthorityState()

        state.swarm.on('connection', socket => {
          authReplica.replicate(socket)
          publicCore.replicate(socket)
          corrCore.replicate(socket)
        })
        if (!cfg.offlineAuthority) {
          state.swarm.join(authReplica.discoveryKey, { server: true, client: true })
        }
        const pubDisc = state.swarm.join(publicCore.discoveryKey, { server: true, client: false })
        const corrDisc = state.swarm.join(corrCore.discoveryKey, { server: true, client: false })
        await Promise.all([pubDisc.flushed(), corrDisc.flushed()])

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
          publicStateFeedKey: publicCore.key.toString('hex'),
          correspondenceFeedKey: corrCore.key.toString('hex')
        }
      }

      if (role === 'operator-c') {
        const authReplica = new Hypercore(
          join(cfg.storage, 'authority-replica'),
          Buffer.from(cfg.authorityFeedKey, 'hex')
        )
        const publicReplica = new Hypercore(
          join(cfg.storage, 'public-state-replica'),
          Buffer.from(cfg.publicStateFeedKey, 'hex')
        )
        await Promise.all([authReplica.ready(), publicReplica.ready()])
        state.cores.set('authority', authReplica)
        state.cores.set('publicState', publicReplica)

        state.swarm.on('connection', socket => {
          authReplica.replicate(socket)
          publicReplica.replicate(socket)
        })
        state.swarm.join(authReplica.discoveryKey, { server: true, client: true })
        state.swarm.join(publicReplica.discoveryKey, { server: false, client: true })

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
          address: state.dht.address(),
          dhtPublicKey: state.dht.defaultKeyPair.publicKey.toString('hex'),
          swarmPublicKey: state.swarm.keyPair.publicKey.toString('hex'),
          rpcPublicKey: state.rpcServer.publicKey.toString('hex'),
          replicatePublicKey: state.replicateServer.publicKey.toString('hex'),
          identity: publicIdentityView(state.profile)
        }
      }

      throw new Error(`Unsupported role: ${role}`)
    },

    async appendAuthority({ kind, body }) {
      const authCore = state.cores.get('authority')
      const seq = authCore.length
      const record = createSignedAuthorityRecord(seq, kind, body, state.profile)
      await authCore.append(Buffer.from(JSON.stringify(record)))
      return { seq, length: authCore.length }
    },

    async syncCores({ coreName, expectedLength }) {
      const core = state.cores.get(coreName)
      const items = await readAllBlocks(core, expectedLength, { wait: true, timeout: 15000 })
      if (coreName === 'authority') {
        state.authorityState = reduceAuthorityState(items, state.founderEd25519Pub)
      }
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

    async verifyPublicGreeting({ replicatePublicKey, storage, feedKey, expectedCount, expectedContent, aliceEd25519Pub }) {
      const rep = await replicateCoreOverDht(state.dht, replicatePublicKey, storage, feedKey, expectedCount)
      const entry = rep.items[0]
      const sigOk = verifyDomainPayload(
        'commonwealth-hello:write:v1',
        entry.envelope.payload,
        entry.envelope.signature,
        aliceEd25519Pub
      )
      assert.equal(sigOk, true)
      assert.equal(entry.envelope.payload.content, expectedContent)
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

    const opA = spawnRole('operator-a')
    const infoA = await opA.call('init', { storage: dirA, bootstrap: bootAInfo.address, label: 'operator-a' })

    const opB = spawnRole('operator-b')
    const infoB = await opB.call('init', {
      storage: dirB,
      bootstrap: bootAInfo.address,
      label: 'operator-b',
      founderEd25519Pub: infoA.identity.ed25519Pub,
      authorityFeedKey: infoA.authorityFeedKey
    })

    const opC = spawnRole('operator-c')
    const infoC = await opC.call('init', {
      storage: dirC,
      bootstrap: bootAInfo.address,
      label: 'operator-c',
      founderEd25519Pub: infoA.identity.ed25519Pub,
      authorityFeedKey: infoA.authorityFeedKey,
      publicStateFeedKey: infoB.publicStateFeedKey
    })

    const aliceD1 = spawnRole('alice')
    const infoAlice = await aliceD1.call('init', { storage: dirAliceD1, bootstrap: bootAInfo.address, label: 'alice' })

    const bob = spawnRole('bob')
    const infoBob = await bob.call('init', { storage: dirBob, bootstrap: bootAInfo.address, label: 'bob' })

    assert.notEqual(infoA.dhtPublicKey, infoB.dhtPublicKey)
    assert.notEqual(infoB.dhtPublicKey, infoC.dhtPublicKey)
    assert.notEqual(infoA.identity.id, infoB.identity.id)
    assert.notEqual(infoAlice.identity.id, infoBob.identity.id)

    report('topology-initialized', {
      operatorA: { id: infoA.identity.id, dhtPublicKey: infoA.dhtPublicKey, startedEmpty: infoA.startedEmpty },
      operatorB: { id: infoB.identity.id, dhtPublicKey: infoB.dhtPublicKey, startedEmpty: infoB.startedEmpty },
      operatorC: { id: infoC.identity.id, dhtPublicKey: infoC.dhtPublicKey, startedEmpty: infoC.startedEmpty },
      aliceD1: { id: infoAlice.identity.id, startedEmpty: infoAlice.startedEmpty },
      bob: { id: infoBob.identity.id, startedEmpty: infoBob.startedEmpty }
    })

    // 07 & 09: Admit Alice with invitation + grant resource:alpha and resource:control
    const invitationId = `inv-${runId}`
    await opA.call('appendAuthority', {
      kind: 'ADMIT_MEMBER',
      body: { invitationId, member: infoAlice.identity }
    })
    await opA.call('appendAuthority', {
      kind: 'GRANT_CAPABILITY',
      body: { memberId: infoAlice.identity.id, resource: 'resource:alpha', actions: ['read', 'write'] }
    })
    await opA.call('appendAuthority', {
      kind: 'GRANT_CAPABILITY',
      body: { memberId: infoAlice.identity.id, resource: 'resource:control', actions: ['read', 'write'] }
    })
    const [syncAuthB1, syncAuthC1] = await Promise.all([
      opB.call('syncCores', { coreName: 'authority', expectedLength: 3 }),
      opC.call('syncCores', { coreName: 'authority', expectedLength: 3 })
    ])
    assert.equal(syncAuthB1.treeHash, syncAuthC1.treeHash)
    report('governance-admitted', {
      invitationId,
      aliceId: infoAlice.identity.id,
      authorityFeedKey: infoA.authorityFeedKey,
      authorityLength: 3,
      authorityTreeHash: syncAuthB1.treeHash,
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
      expectedContent: greetingText,
      aliceEd25519Pub: infoAlice.identity.ed25519Pub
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

    // 09: Revoke resource:alpha; B and C replicate revocation, reject resource:alpha, permit resource:control
    await opA.call('appendAuthority', {
      kind: 'REVOKE_CAPABILITY',
      body: { memberId: infoAlice.identity.id, resource: 'resource:alpha' }
    })
    await Promise.all([
      opB.call('syncCores', { coreName: 'authority', expectedLength: 4 }),
      opC.call('syncCores', { coreName: 'authority', expectedLength: 4 })
    ])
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
      authorityLength: 4,
      operatorBRejected: revokedAlphaAtB.code,
      operatorCRejected: revokedAlphaAtC.code,
      operatorCPermittedControl: controlAtC.ok,
      controlResourcePermitted: true,
      publicStateLength: syncPubC2.length
    })

    // 07: Revoke Alice's membership; C rejects member operation while standalone Ed25519 identity still verifies
    await opA.call('appendAuthority', {
      kind: 'REVOKE_MEMBER',
      body: { memberId: infoAlice.identity.id }
    })
    await Promise.all([
      opB.call('syncCores', { coreName: 'authority', expectedLength: 5 }),
      opC.call('syncCores', { coreName: 'authority', expectedLength: 5 })
    ])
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
      authorityLength: 5,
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
      label: 'operator-b',
      founderEd25519Pub: infoA.identity.ed25519Pub,
      authorityFeedKey: infoA.authorityFeedKey,
      offlineAuthority: true
    })
    assert.equal(infoSurvivingB.startedEmpty, false)
    assert.equal(infoSurvivingB.retainedLengths.authority, 5)
    assert.equal(infoSurvivingB.retainedLengths.publicState, 2)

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
      survivingOperatorBRetainedLengths: infoSurvivingB.retainedLengths,
      aliceD2IdentityId: infoAliceD2.identity.id,
      originalPublicKeyMatched: d2ChallengeProof.ed25519Pub === infoAlice.identity.ed25519Pub,
      survivingOperatorBVerifiedChallenge: d2ChallengeProof.ok
    })

    await aliceD2.stop()
    await survivingB.stop()
    await bootstrapB.stop('SIGKILL')

    const metrics = await measureCodeSections()
    report('code-composition-metrics', metrics)
    report('result', {
      testsExercised: ['05', '06', '07', '08', '09'],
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
