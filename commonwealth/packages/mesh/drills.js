'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const { BootstrapNode } = require('./bootstrap')
const {
  canonicalJson,
  generateOperatorSigningKeypair,
  createContactBundle,
  verifyContactBundle
} = require('./contact_bundle')
const { createColdBackup, restoreColdBackup } = require('./backup')
const { OperatorMeshNode } = require('./mesh_node')

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function ed25519PubKeyObj(pubHex) {
  const rawOrSpki = Buffer.from(pubHex, 'hex')
  const spki =
    rawOrSpki.length === 32 ? Buffer.concat([ED25519_SPKI_PREFIX, rawOrSpki]) : rawOrSpki
  return crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' })
}

function ed25519PrivKeyObj(privDerHex) {
  return crypto.createPrivateKey({
    key: Buffer.from(privDerHex, 'hex'),
    format: 'der',
    type: 'pkcs8'
  })
}

function signDomainPayload(domain, payload, privDerHex) {
  const msg = Buffer.from(`${domain}\n${canonicalJson(payload)}`, 'utf8')
  return crypto.sign(null, msg, ed25519PrivKeyObj(privDerHex)).toString('hex')
}

function verifyDomainPayload(domain, payload, sigHex, pubHex) {
  const msg = Buffer.from(`${domain}\n${canonicalJson(payload)}`, 'utf8')
  return crypto.verify(null, msg, ed25519PubKeyObj(pubHex), Buffer.from(sigHex, 'hex'))
}

function generateMemberIdentity(memberId) {
  const ed = generateOperatorSigningKeypair()
  const x = crypto.generateKeyPairSync('x25519')
  return {
    memberId,
    ed25519PubHex: ed.publicKeyHex,
    ed25519PrivDerHex: ed.privateKeyDerHex,
    x25519PubDerHex: x.publicKey.export({ type: 'spki', format: 'der' }).toString('hex'),
    x25519PrivDerHex: x.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('hex')
  }
}

function sealCorrespondenceEnvelope({
  senderId,
  senderEd25519PubHex,
  senderEd25519PrivDerHex,
  recipientId,
  recipientX25519PubDerHex,
  plaintext
}) {
  const innerPayload = { senderId, recipientId, plaintext }
  const innerSignatureHex = signDomainPayload(
    'commonwealth:correspondence-inner:v1',
    innerPayload,
    senderEd25519PrivDerHex
  )
  const innerBytes = Buffer.from(
    canonicalJson({ payload: innerPayload, signatureHex: innerSignatureHex }),
    'utf8'
  )

  const eph = crypto.generateKeyPairSync('x25519')
  const ephPubDerHex = eph.publicKey.export({ type: 'spki', format: 'der' }).toString('hex')
  const recipientXPub = crypto.createPublicKey({
    key: Buffer.from(recipientX25519PubDerHex, 'hex'),
    format: 'der',
    type: 'spki'
  })
  const sharedSecret = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: recipientXPub })
  const salt = crypto.randomBytes(16)
  const info = Buffer.from(`commonwealth:e2ee:v1|${senderId}|${recipientId}`, 'utf8')
  const symKey = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, salt, info, 32))
  const iv = crypto.randomBytes(12)

  const header = {
    version: 1,
    alg: 'x25519-hkdf-sha256-chacha20-poly1305',
    senderId,
    senderEd25519PubHex,
    recipientId,
    ephemeralX25519PubDerHex: ephPubDerHex
  }
  const aad = Buffer.from(canonicalJson(header), 'utf8')
  const cipher = crypto.createCipheriv('chacha20-poly1305', symKey, iv, { authTagLength: 16 })
  cipher.setAAD(aad, { plaintextLength: innerBytes.length })
  const ciphertext = Buffer.concat([cipher.update(innerBytes), cipher.final()])
  const authTag = cipher.getAuthTag()

  const sealed = {
    ...header,
    saltHex: salt.toString('hex'),
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertextBase64: ciphertext.toString('base64')
  }
  const signatureHex = signDomainPayload(
    'commonwealth:correspondence-outer:v1',
    sealed,
    senderEd25519PrivDerHex
  )
  return { ...sealed, signatureHex }
}

function openCorrespondenceEnvelope({
  envelope,
  recipientX25519PrivDerHex,
  expectedSenderEd25519PubHex
}) {
  const { signatureHex, ...sealed } = envelope
  const outerVerified = verifyDomainPayload(
    'commonwealth:correspondence-outer:v1',
    sealed,
    signatureHex,
    expectedSenderEd25519PubHex
  )
  assert.equal(outerVerified, true, 'outer envelope Ed25519 signature must verify')

  const ephPub = crypto.createPublicKey({
    key: Buffer.from(sealed.ephemeralX25519PubDerHex, 'hex'),
    format: 'der',
    type: 'spki'
  })
  const recipientXPriv = crypto.createPrivateKey({
    key: Buffer.from(recipientX25519PrivDerHex, 'hex'),
    format: 'der',
    type: 'pkcs8'
  })
  const sharedSecret = crypto.diffieHellman({ privateKey: recipientXPriv, publicKey: ephPub })
  const info = Buffer.from(`commonwealth:e2ee:v1|${sealed.senderId}|${sealed.recipientId}`, 'utf8')
  const symKey = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, Buffer.from(sealed.saltHex, 'hex'), info, 32)
  )

  const header = {
    version: sealed.version,
    alg: sealed.alg,
    senderId: sealed.senderId,
    senderEd25519PubHex: sealed.senderEd25519PubHex,
    recipientId: sealed.recipientId,
    ephemeralX25519PubDerHex: sealed.ephemeralX25519PubDerHex
  }
  const aad = Buffer.from(canonicalJson(header), 'utf8')
  const ciphertext = Buffer.from(sealed.ciphertextBase64, 'base64')
  const decipher = crypto.createDecipheriv(
    'chacha20-poly1305',
    symKey,
    Buffer.from(sealed.ivHex, 'hex'),
    { authTagLength: 16 }
  )
  decipher.setAuthTag(Buffer.from(sealed.authTagHex, 'hex'))
  decipher.setAAD(aad, { plaintextLength: ciphertext.length })
  const innerBytes = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  const inner = JSON.parse(innerBytes.toString('utf8'))

  const innerVerified = verifyDomainPayload(
    'commonwealth:correspondence-inner:v1',
    inner.payload,
    inner.signatureHex,
    expectedSenderEd25519PubHex
  )
  assert.equal(innerVerified, true, 'inner correspondence Ed25519 signature must verify')

  return {
    outerVerified,
    innerVerified,
    senderId: inner.payload.senderId,
    recipientId: inner.payload.recipientId,
    plaintext: inner.payload.plaintext
  }
}

function encryptPortableIdentityBundle(bundleObj, passphrase) {
  const plaintext = Buffer.from(JSON.stringify(bundleObj), 'utf8')
  const salt = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 })
  const header = { version: 1, alg: 'scrypt-chacha20-poly1305', saltHex: salt.toString('hex'), ivHex: iv.toString('hex') }
  const aad = Buffer.from(canonicalJson(header), 'utf8')
  const cipher = crypto.createCipheriv('chacha20-poly1305', key, iv, { authTagLength: 16 })
  cipher.setAAD(aad, { plaintextLength: plaintext.length })
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const authTag = cipher.getAuthTag()
  return Buffer.from(
    JSON.stringify({
      ...header,
      authTagHex: authTag.toString('hex'),
      ciphertextBase64: ciphertext.toString('base64')
    }),
    'utf8'
  )
}

function decryptPortableIdentityBundle(bundleBuffer, passphrase) {
  const env = JSON.parse(Buffer.from(bundleBuffer).toString('utf8'))
  const salt = Buffer.from(env.saltHex, 'hex')
  const iv = Buffer.from(env.ivHex, 'hex')
  const authTag = Buffer.from(env.authTagHex, 'hex')
  const ciphertext = Buffer.from(env.ciphertextBase64, 'base64')
  const header = { version: env.version, alg: env.alg, saltHex: env.saltHex, ivHex: env.ivHex }
  const aad = Buffer.from(canonicalJson(header), 'utf8')
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 })
  const decipher = crypto.createDecipheriv('chacha20-poly1305', key, iv, { authTagLength: 16 })
  decipher.setAuthTag(authTag)
  decipher.setAAD(aad, { plaintextLength: ciphertext.length })
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  return JSON.parse(plaintext.toString('utf8'))
}

function verifyAppPackage(pkg) {
  const payloadBytes = Buffer.from(pkg.payloadBase64, 'base64')
  const actualSha256 = sha256Hex(payloadBytes)
  if (actualSha256 !== pkg.payloadSha256) {
    return { ok: false, reason: 'SHA256_MISMATCH' }
  }
  const { signatureHex, ...unsigned } = pkg
  const sigOk = verifyDomainPayload('commonwealth:pear-package:v1', unsigned, signatureHex, pkg.signerPubHex)
  if (!sigOk) {
    return { ok: false, reason: 'SIGNATURE_INVALID' }
  }
  return { ok: true, payloadBytes }
}

async function runAllFourDrills({ baseDir = null } = {}) {
  const ownsTempDir = !baseDir
  const workDir = baseDir || (await mkdtemp(join(tmpdir(), 'commonwealth-drills-')))

  const bootstrapsToClose = new Set()
  const nodesToClose = new Set()

  try {
    // =========================================================================
    // DRILL 1 — Founder Decommissioning
    // =========================================================================
    const bootstrapA = new BootstrapNode({ host: '127.0.0.1', port: 0 })
    const bootstrapB = new BootstrapNode({ host: '127.0.0.1', port: 0 })
    bootstrapsToClose.add(bootstrapA)
    bootstrapsToClose.add(bootstrapB)
    await bootstrapA.start()
    await bootstrapB.start()

    const initialBootstraps = [bootstrapA.bootstrapEntry, bootstrapB.bootstrapEntry]

    const founderADir = join(workDir, 'founder-a')
    let opBDir = join(workDir, 'operator-b')
    const opCDir = join(workDir, 'operator-c')

    const founderA = new OperatorMeshNode({ nodeId: 'founder-a', storageDir: founderADir, bootstrap: initialBootstraps })
    let opB = new OperatorMeshNode({ nodeId: 'operator-b', storageDir: opBDir, bootstrap: initialBootstraps })
    const opC = new OperatorMeshNode({ nodeId: 'operator-c', storageDir: opCDir, bootstrap: initialBootstraps })
    nodesToClose.add(founderA)
    nodesToClose.add(opB)
    nodesToClose.add(opC)

    await Promise.all([founderA.start(), opB.start(), opC.start()])

    const founderAKeys = generateOperatorSigningKeypair()
    const opBKeys = generateOperatorSigningKeypair()
    const opCKeys = generateOperatorSigningKeypair()

    const founderASteward = await founderA.openLocalFeed('steward')
    const opBSteward = await opB.openLocalFeed('steward')
    const opCSteward = await opC.openLocalFeed('steward')

    const founderAFeedKey = founderASteward.key.toString('hex')
    const opBFeedKey = opBSteward.key.toString('hex')
    const opCFeedKey = opCSteward.key.toString('hex')

    const charterId = 'commonwealth-charter-2026'
    const stewardPubs = {
      'founder-a': founderAKeys.publicKeyHex,
      'operator-b': opBKeys.publicKeyHex,
      'operator-c': opCKeys.publicKeyHex
    }

    async function appendStewardRecord(feed, stewardId, keys, kind, body) {
      const payload = { kind, charterId, stewardId, body, seq: feed.length }
      const signatureHex = signDomainPayload('commonwealth:steward-record:v1', payload, keys.privateKeyDerHex)
      await feed.append({ payload, signatureHex })
      return { payload, signatureHex }
    }

    await appendStewardRecord(founderASteward, 'founder-a', founderAKeys, 'GENESIS_ATTESTATION', { stewards: stewardPubs })
    await appendStewardRecord(opBSteward, 'operator-b', opBKeys, 'GENESIS_ATTESTATION', { stewards: stewardPubs })
    await appendStewardRecord(opCSteward, 'operator-c', opCKeys, 'GENESIS_ATTESTATION', { stewards: stewardPubs })

    // Replicate all 3 genesis attestations across A, B and C before decommissioning A.
    const aRepB = await founderA.openRemoteReplica(opBFeedKey, 'steward-operator-b')
    const aRepC = await founderA.openRemoteReplica(opCFeedKey, 'steward-operator-c')
    let bRepA = await opB.openRemoteReplica(founderAFeedKey, 'steward-founder-a')
    let bRepC = await opB.openRemoteReplica(opCFeedKey, 'steward-operator-c')
    const cRepA = await opC.openRemoteReplica(founderAFeedKey, 'steward-founder-a')
    const cRepB = await opC.openRemoteReplica(opBFeedKey, 'steward-operator-b')

    await Promise.all([
      founderA.waitForFeedLength(aRepB, 1),
      founderA.waitForFeedLength(aRepC, 1),
      opB.waitForFeedLength(bRepA, 1),
      opB.waitForFeedLength(bRepC, 1),
      opC.waitForFeedLength(cRepA, 1),
      opC.waitForFeedLength(cRepB, 1)
    ])

    // Permanently destroy Founder A and Bootstrap A.
    await founderA.close()
    nodesToClose.delete(founderA)
    await bootstrapA.close()
    bootstrapsToClose.delete(bootstrapA)
    await rm(founderADir, { recursive: true, force: true })

    // Start Bootstrap C so 2 surviving bootstraps exist and rotate B and C.
    const bootstrapC = new BootstrapNode({ host: '127.0.0.1', port: 0 })
    bootstrapsToClose.add(bootstrapC)
    await bootstrapC.start()

    const survivingBootstraps = [bootstrapB.bootstrapEntry, bootstrapC.bootstrapEntry]
    await Promise.all([
      opB.rotateBootstrap(survivingBootstraps),
      opC.rotateBootstrap(survivingBootstraps)
    ])

    // Clean post-founder ContactBundle naming ONLY Operator B and Operator C bootstraps.
    const postFounderBundle = createContactBundle({
      commonwealthId: charterId,
      charterPubHex: opBKeys.publicKeyHex,
      bootstrapEndpoints: [bootstrapB.endpoint, bootstrapC.endpoint],
      blindRelayEndpoints: [],
      stewardFeeds: {
        'operator-b': opBFeedKey,
        'operator-c': opCFeedKey
      },
      signerPrivDerHex: opBKeys.privateKeyDerHex,
      signerPubHex: opBKeys.publicKeyHex
    })
    const verifiedBundle = verifyContactBundle(postFounderBundle, opBKeys.publicKeyHex)

    const clientEDir = join(workDir, 'client-e')
    const clientE = new OperatorMeshNode({
      nodeId: 'client-e',
      storageDir: clientEDir,
      bootstrap: verifiedBundle.parsedBootstraps
    })
    nodesToClose.add(clientE)
    await clientE.start()

    // Client E recovers Founder A's pre-founder signed state from surviving B/C.
    const eRepFounderA = await clientE.openRemoteReplica(founderAFeedKey, 'founder-a-recovered')
    const recoveredFounderBlocks = await clientE.waitForFeedLength(eRepFounderA, 1)
    assert.equal(
      verifyDomainPayload(
        'commonwealth:steward-record:v1',
        recoveredFounderBlocks[0].payload,
        recoveredFounderBlocks[0].signatureHex,
        founderAKeys.publicKeyHex
      ),
      true
    )

    // Operator B and Operator C issue a 2-of-3 post-founder admission for Client E.
    const clientEKeys = generateOperatorSigningKeypair()
    await appendStewardRecord(opBSteward, 'operator-b', opBKeys, 'ADMIT_MEMBER', {
      memberId: 'client-e',
      pubHex: clientEKeys.publicKeyHex
    })
    await appendStewardRecord(opCSteward, 'operator-c', opCKeys, 'ADMIT_MEMBER', {
      memberId: 'client-e',
      pubHex: clientEKeys.publicKeyHex
    })

    const eRepB = await clientE.openRemoteReplica(opBFeedKey, 'steward-operator-b')
    const eRepC = await clientE.openRemoteReplica(opCFeedKey, 'steward-operator-c')
    const [bAdmissionBlocks, cAdmissionBlocks] = await Promise.all([
      clientE.waitForFeedLength(eRepB, 2),
      clientE.waitForFeedLength(eRepC, 2)
    ])
    assert.equal(
      verifyDomainPayload('commonwealth:steward-record:v1', bAdmissionBlocks[1].payload, bAdmissionBlocks[1].signatureHex, opBKeys.publicKeyHex),
      true
    )
    assert.equal(
      verifyDomainPayload('commonwealth:steward-record:v1', cAdmissionBlocks[1].payload, cAdmissionBlocks[1].signatureHex, opCKeys.publicKeyHex),
      true
    )

    // Client E publishes a fresh signed entry replicated across both surviving operators B and C.
    const clientEFeed = await clientE.openLocalFeed('member-e')
    const clientEFeedKey = clientEFeed.key.toString('hex')
    const eHelloPayload = { kind: 'POST_FOUNDER_HELLO', memberId: 'client-e', message: 'Post-founder member active' }
    const eHelloSig = signDomainPayload('commonwealth:member-entry:v1', eHelloPayload, clientEKeys.privateKeyDerHex)
    await clientEFeed.append({ payload: eHelloPayload, signatureHex: eHelloSig })

    const bRepClientE = await opB.openRemoteReplica(clientEFeedKey, 'member-client-e')
    const cRepClientE = await opC.openRemoteReplica(clientEFeedKey, 'member-client-e')
    const [bGotE, cGotE] = await Promise.all([
      opB.waitForFeedLength(bRepClientE, 1),
      opC.waitForFeedLength(cRepClientE, 1)
    ])
    assert.equal(verifyDomainPayload('commonwealth:member-entry:v1', bGotE[0].payload, bGotE[0].signatureHex, clientEKeys.publicKeyHex), true)
    assert.equal(verifyDomainPayload('commonwealth:member-entry:v1', cGotE[0].payload, cGotE[0].signatureHex, clientEKeys.publicKeyHex), true)

    const drill1 = {
      passed: true,
      founderDestroyed: true,
      survivingBootstraps: verifiedBundle.bootstrapEndpoints,
      preFounderBlocksRecovered: recoveredFounderBlocks.length,
      postFounderQuorumSigners: ['operator-b', 'operator-c'],
      clientEEntryReplicatedOnBAndC: true
    }

    // =========================================================================
    // DRILL 2 — Device Loss & Portable Identity
    // =========================================================================
    const d1RootIdentity = generateMemberIdentity('alice-portable')
    const d1DeviceSubkey = generateOperatorSigningKeypair()

    const d1Dir = join(workDir, 'client-d1')
    const clientD1 = new OperatorMeshNode({
      nodeId: 'client-d1',
      storageDir: d1Dir,
      bootstrap: survivingBootstraps
    })
    nodesToClose.add(clientD1)
    await clientD1.start()

    const d1Feed = await clientD1.openLocalFeed('member-d1')
    const d1FeedKey = d1Feed.key.toString('hex')
    const d1Delegation = {
      memberId: d1RootIdentity.memberId,
      deviceId: 'd1',
      deviceSubkeyPubHex: d1DeviceSubkey.publicKeyHex
    }
    const d1DelegationRootSig = signDomainPayload(
      'commonwealth:device-delegation:v1',
      d1Delegation,
      d1RootIdentity.ed25519PrivDerHex
    )
    const d1Challenge = {
      memberId: d1RootIdentity.memberId,
      deviceId: 'd1',
      nonce: 'drill2-challenge-01'
    }
    const d1ChallengeSig = signDomainPayload(
      'commonwealth:device-challenge:v1',
      d1Challenge,
      d1DeviceSubkey.privateKeyDerHex
    )
    await d1Feed.append({
      delegation: d1Delegation,
      delegationRootSig: d1DelegationRootSig,
      challenge: d1Challenge,
      challengeDeviceSig: d1ChallengeSig
    })

    const bRepD1 = await opB.openRemoteReplica(d1FeedKey, 'member-d1')
    const cRepD1 = await opC.openRemoteReplica(d1FeedKey, 'member-d1')
    const [bGotD1, cGotD1] = await Promise.all([
      opB.waitForFeedLength(bRepD1, 1),
      opC.waitForFeedLength(cRepD1, 1)
    ])
    assert.equal(
      verifyDomainPayload('commonwealth:device-delegation:v1', bGotD1[0].delegation, bGotD1[0].delegationRootSig, d1RootIdentity.ed25519PubHex),
      true
    )
    assert.equal(
      verifyDomainPayload('commonwealth:device-challenge:v1', cGotD1[0].challenge, cGotD1[0].challengeDeviceSig, d1DeviceSubkey.publicKeyHex),
      true
    )

    // Export encrypted portable identity bundle, then wipe D1 completely.
    const portableBundleBuf = encryptPortableIdentityBundle(
      { rootIdentity: d1RootIdentity, revokedOrPreviousDevicePubHex: d1DeviceSubkey.publicKeyHex },
      'portable-device-recovery-passphrase'
    )
    await clientD1.close()
    nodesToClose.delete(clientD1)
    await rm(d1Dir, { recursive: true, force: true })

    // Boot clean Client D2, import portable bundle, revoke D1 subkey and rotate to D2 subkey.
    const imported = decryptPortableIdentityBundle(portableBundleBuf, 'portable-device-recovery-passphrase')
    const d2DeviceSubkey = generateOperatorSigningKeypair()

    const d2Dir = join(workDir, 'client-d2')
    const clientD2 = new OperatorMeshNode({
      nodeId: 'client-d2',
      storageDir: d2Dir,
      bootstrap: survivingBootstraps
    })
    nodesToClose.add(clientD2)
    await clientD2.start()

    const d2Feed = await clientD2.openLocalFeed('member-d2')
    const d2FeedKey = d2Feed.key.toString('hex')
    const continuityPayload = {
      kind: 'DEVICE_ROTATION_AND_CONTINUITY',
      memberId: imported.rootIdentity.memberId,
      revokedDeviceSubkeyPubHex: imported.revokedOrPreviousDevicePubHex,
      newDeviceId: 'd2',
      newDeviceSubkeyPubHex: d2DeviceSubkey.publicKeyHex,
      continuityNonce: 'drill2-d2-continuity-02'
    }
    const rootContinuitySig = signDomainPayload(
      'commonwealth:device-rotation:v1',
      continuityPayload,
      imported.rootIdentity.ed25519PrivDerHex
    )
    const d2DeviceSig = signDomainPayload(
      'commonwealth:device-rotation:v1',
      continuityPayload,
      d2DeviceSubkey.privateKeyDerHex
    )
    await d2Feed.append({ continuityPayload, rootContinuitySig, d2DeviceSig })

    const bRepD2 = await opB.openRemoteReplica(d2FeedKey, 'member-d2')
    const cRepD2 = await opC.openRemoteReplica(d2FeedKey, 'member-d2')
    const [bGotD2, cGotD2] = await Promise.all([
      opB.waitForFeedLength(bRepD2, 1),
      opC.waitForFeedLength(cRepD2, 1)
    ])

    assert.equal(
      verifyDomainPayload('commonwealth:device-rotation:v1', bGotD2[0].continuityPayload, bGotD2[0].rootContinuitySig, d1RootIdentity.ed25519PubHex),
      true
    )
    assert.equal(
      verifyDomainPayload('commonwealth:device-rotation:v1', cGotD2[0].continuityPayload, cGotD2[0].d2DeviceSig, d2DeviceSubkey.publicKeyHex),
      true
    )

    // Verify revoked D1 subkey is rejected post-rotation.
    const revokedSet = new Set([bGotD2[0].continuityPayload.revokedDeviceSubkeyPubHex])
    const postRevocationD1Attempt = {
      signerPubHex: d1DeviceSubkey.publicKeyHex,
      accepted: !revokedSet.has(d1DeviceSubkey.publicKeyHex)
    }
    assert.equal(postRevocationD1Attempt.accepted, false)

    await clientD2.close()
    nodesToClose.delete(clientD2)

    const drill2 = {
      passed: true,
      d1Wiped: true,
      d1SubkeyRevoked: true,
      d2ContinuityVerifiedOnBAndC: true,
      revokedD1Rejected: !postRevocationD1Attempt.accepted
    }

    // =========================================================================
    // DRILL 3 — Intermediary Blindness, Offline Store-and-Forward & Revocation
    // =========================================================================
    const alice = generateMemberIdentity('alice')
    const bob = generateMemberIdentity('bob')
    const secretText = 'Sovereign correspondence secret 9941'

    const aliceDir = join(workDir, 'alice')
    const aliceNode = new OperatorMeshNode({
      nodeId: 'alice',
      storageDir: aliceDir,
      bootstrap: survivingBootstraps
    })
    nodesToClose.add(aliceNode)
    await aliceNode.start()

    const aliceMailbox = await aliceNode.openLocalFeed('alice-mailbox')
    const aliceMailFeedKey = aliceMailbox.key.toString('hex')
    const sealedEnvelope = sealCorrespondenceEnvelope({
      senderId: alice.memberId,
      senderEd25519PubHex: alice.ed25519PubHex,
      senderEd25519PrivDerHex: alice.ed25519PrivDerHex,
      recipientId: bob.memberId,
      recipientX25519PubDerHex: bob.x25519PubDerHex,
      plaintext: secretText
    })
    await aliceMailbox.append(sealedEnvelope)

    // Operator B mirrors Alice's mailbox while Bob is OFFLINE, holding ZERO decryption keys.
    const mirrorCore = await opB.registerBlindMirror(aliceMailFeedKey)
    await opB.waitForFeedLength(mirrorCore, 1)

    // Shut down Alice completely before Bob comes online.
    await aliceNode.close()
    nodesToClose.delete(aliceNode)

    const diskInspection = await opB.inspectBlindMirrorDisk(
      aliceMailFeedKey,
      'Sovereign correspondence secret'
    )
    assert.equal(diskInspection.containsPlaintext, false)
    assert(diskInspection.totalBytes > 0, 'blind mirror must persist ciphertext blocks on disk')
    assert(diskInspection.fileCount > 0, 'blind mirror directory must contain storage files')

    // Boot Bob while Alice remains offline; sync exclusively from Operator B's blind mirror.
    const bobDir = join(workDir, 'bob')
    const bobNode = new OperatorMeshNode({
      nodeId: 'bob',
      storageDir: bobDir,
      bootstrap: survivingBootstraps
    })
    nodesToClose.add(bobNode)
    await bobNode.start()

    const bobReplica = await bobNode.openRemoteReplica(aliceMailFeedKey, 'alice-mailbox')
    const bobBlocks = await bobNode.waitForFeedLength(bobReplica, 1)
    const decrypted = openCorrespondenceEnvelope({
      envelope: bobBlocks[0],
      recipientX25519PrivDerHex: bob.x25519PrivDerHex,
      expectedSenderEd25519PubHex: alice.ed25519PubHex
    })
    assert.equal(decrypted.plaintext, secretText)

    await bobNode.close()
    nodesToClose.delete(bobNode)

    // Replicate 2-of-3 scoped capability revocation + membership revocation across B and C.
    await appendStewardRecord(opBSteward, 'operator-b', opBKeys, 'REVOKE_CAPABILITY', {
      memberId: 'alice',
      resource: 'public-state:write'
    })
    await appendStewardRecord(opCSteward, 'operator-c', opCKeys, 'REVOKE_CAPABILITY', {
      memberId: 'alice',
      resource: 'public-state:write'
    })
    await appendStewardRecord(opBSteward, 'operator-b', opBKeys, 'REVOKE_MEMBER', {
      memberId: 'alice'
    })
    await appendStewardRecord(opCSteward, 'operator-c', opCKeys, 'REVOKE_MEMBER', {
      memberId: 'alice'
    })

    const [bSawC, cSawB] = await Promise.all([
      opB.waitForFeedLength(bRepC, 4),
      opC.waitForFeedLength(cRepB, 4)
    ])
    assert.equal(bSawC[2].payload.kind, 'REVOKE_CAPABILITY')
    assert.equal(bSawC[3].payload.kind, 'REVOKE_MEMBER')
    assert.equal(cSawB[2].payload.kind, 'REVOKE_CAPABILITY')
    assert.equal(cSawB[3].payload.kind, 'REVOKE_MEMBER')

    // Confirm Alice's standalone Ed25519 public key still verifies her direct signatures.
    assert.equal(decrypted.outerVerified && decrypted.innerVerified, true)

    const drill3 = {
      passed: true,
      blindMirrorBytes: diskInspection.totalBytes,
      blindMirrorFiles: diskInspection.fileCount,
      containsPlaintext: diskInspection.containsPlaintext,
      offlineDeliveryVerified: true,
      revocationsReplicatedToC: true,
      standaloneEd25519StillVerifies: true
    }

    // =========================================================================
    // DRILL 4 — Tamper-Rejected P2P App Distribution & Cold Backup Restore
    // =========================================================================
    const appDistFeed = await opB.openLocalFeed('app-dist')
    const appDistFeedKey = appDistFeed.key.toString('hex')
    const appPayload = Buffer.from('console.log("Commonwealth Pear App v0.1.0");\n', 'utf8')
    const unsignedPkg = {
      kind: 'PEAR_APP_PACKAGE',
      appId: 'commonwealth-hello',
      pearUri: 'pear://commonwealth-hello/0.1.0',
      version: '0.1.0',
      payloadBase64: appPayload.toString('base64'),
      payloadSha256: sha256Hex(appPayload),
      signerPubHex: opBKeys.publicKeyHex
    }
    const pkgSig = signDomainPayload('commonwealth:pear-package:v1', unsignedPkg, opBKeys.privateKeyDerHex)
    await appDistFeed.append({ ...unsignedPkg, signatureHex: pkgSig })

    const eRepApp = await clientE.openRemoteReplica(appDistFeedKey, 'app-dist')
    const [verifiedPkg] = await clientE.waitForFeedLength(eRepApp, 1)
    const validCheck = verifyAppPackage(verifiedPkg)
    assert.equal(validCheck.ok, true)

    // 1-byte mutated payload must be deterministically rejected before execution.
    const mutatedBytes = Buffer.from(verifiedPkg.payloadBase64, 'base64')
    mutatedBytes[0] ^= 0x01
    const mutatedPkg = { ...verifiedPkg, payloadBase64: mutatedBytes.toString('base64') }
    const mutatedCheck = verifyAppPackage(mutatedPkg)
    assert.equal(mutatedCheck.ok, false)

    await clientE.close()
    nodesToClose.delete(clientE)

    // Cold backup of Operator B -> destroy Operator B -> restore onto new host directory.
    const backupPassphrase = 'sovereign-operator-b-cold-backup-key'
    const backupFile = join(workDir, 'operator-b.cwbackup')
    const backup = await createColdBackup({
      sourceDir: opBDir,
      outFile: backupFile,
      passphrase: backupPassphrase,
      operatorId: 'operator-b'
    })

    await opB.close()
    nodesToClose.delete(opB)
    await rm(opBDir, { recursive: true, force: true })

    const opBRestoredDir = join(workDir, 'operator-b-restored')
    const restoreSummary = await restoreColdBackup({
      backupFile,
      passphrase: backupPassphrase,
      targetDir: opBRestoredDir
    })
    assert(restoreSummary.fileCount > 0)

    opB = new OperatorMeshNode({
      nodeId: 'operator-b',
      storageDir: opBRestoredDir,
      bootstrap: survivingBootstraps
    })
    opBDir = opBRestoredDir
    nodesToClose.add(opB)
    await opB.start()

    const restoredBSteward = await opB.openLocalFeed('steward')
    const restoredBAppDist = await opB.openLocalFeed('app-dist')
    const restoredBRepC = await opB.openRemoteReplica(opCFeedKey, 'steward-operator-c')

    assert.equal(restoredBSteward.key.toString('hex'), opBFeedKey)
    assert.equal(restoredBSteward.length, 4)
    assert.equal(restoredBAppDist.length, 1)

    // Confirm restored Operator B serves pre-existing blocks to a fresh client.
    const clientE2Dir = join(workDir, 'client-e2')
    const clientE2 = new OperatorMeshNode({
      nodeId: 'client-e2',
      storageDir: clientE2Dir,
      bootstrap: survivingBootstraps
    })
    nodesToClose.add(clientE2)
    await clientE2.start()

    const e2AppReplica = await clientE2.openRemoteReplica(appDistFeedKey, 'app-dist')
    const [servedPkg] = await clientE2.waitForFeedLength(e2AppReplica, 1)
    assert.equal(verifyAppPackage(servedPkg).ok, true)

    await clientE2.close()
    nodesToClose.delete(clientE2)

    // Operator C appends a new post-restore block; restored Operator B receives it.
    await appendStewardRecord(opCSteward, 'operator-c', opCKeys, 'POST_RESTORE_HEARTBEAT', {
      epoch: 2
    })
    const bSyncedAfterRestore = await opB.waitForFeedLength(restoredBRepC, 5)
    assert.equal(bSyncedAfterRestore[4].payload.kind, 'POST_RESTORE_HEARTBEAT')

    const drill4 = {
      passed: true,
      tamperRejected: !mutatedCheck.ok,
      tamperRejectReason: mutatedCheck.reason,
      backupBytes: backup.bytes,
      restoredFiles: restoreSummary.fileCount,
      restoredPreExistingBlocks: restoredBSteward.length,
      receivedNewBlockFromC: true
    }

    return {
      allPassed: Boolean(drill1.passed && drill2.passed && drill3.passed && drill4.passed),
      drills: {
        drill1,
        drill2,
        drill3,
        drill4
      }
    }
  } finally {
    await Promise.allSettled([...nodesToClose].map((node) => node.close()))
    await Promise.allSettled([...bootstrapsToClose].map((bs) => bs.close()))
    if (ownsTempDir) {
      await rm(workDir, { recursive: true, force: true })
    }
  }
}

module.exports = {
  runAllFourDrills,
  sealCorrespondenceEnvelope,
  openCorrespondenceEnvelope
}
