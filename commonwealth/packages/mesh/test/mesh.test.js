'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, readFile, rm, stat, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const {
  BootstrapNode,
  ContactBundleError,
  generateOperatorSigningKeypair,
  createContactBundle,
  verifyContactBundle,
  ColdBackupError,
  createColdBackup,
  restoreColdBackup,
  OperatorMeshNode,
  runAllFourDrills,
  sealCorrespondenceEnvelope,
  openCorrespondenceEnvelope
} = require('..')

test('BootstrapNode starts on ephemeral numeric IPv4 port and closes cleanly', async () => {
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 })
  try {
    const info = await bs.start()
    assert.equal(info.host, '127.0.0.1')
    assert(Number.isInteger(info.port) && info.port > 0)
    assert.equal(bs.endpoint, `127.0.0.1:${info.port}`)
    assert.deepEqual(bs.bootstrapEntry, { host: '127.0.0.1', port: info.port })
    if (bs.dht?.io?.serverSocket?.bound) {
      assert(bs.dht.io.serverSocket.getSendBufferSize() >= 425984)
    }
  } finally {
    await bs.close()
  }

  assert.throws(() => new BootstrapNode({ host: '0.0.0.0', port: 0 }))
  assert.throws(() => new BootstrapNode({ host: 'bootstrap.example.org', port: 49737 }))
})

test('ContactBundle signs, verifies numeric IPv4/IPv6 endpoints and rejects DNS hostnames and tampering', () => {
  const op = generateOperatorSigningKeypair()
  const other = generateOperatorSigningKeypair()
  const feedKey = 'ab'.repeat(32)
  const appFeedKey = 'cd'.repeat(32)

  const bundle = createContactBundle({
    commonwealthId: 'cw-test',
    charterPubHex: op.publicKeyHex,
    bootstrapEndpoints: ['127.0.0.1:49737', '[2001:db8::1]:49737'],
    blindRelayEndpoints: ['198.51.100.12:49738'],
    stewardFeeds: { 'operator-b': feedKey },
    appDirectoryFeedKey: appFeedKey,
    issuedAt: 1765000000,
    signerPrivDerHex: op.privateKeyDerHex,
    signerPubHex: op.publicKeyHex
  })

  const verified = verifyContactBundle(bundle, op.publicKeyHex)
  assert.equal(verified.valid, true)
  assert.deepEqual(verified.parsedBootstraps, [
    { host: '127.0.0.1', port: 49737 },
    { host: '2001:db8::1', port: 49737 }
  ])
  assert.deepEqual(verified.parsedRelays, [{ host: '198.51.100.12', port: 49738 }])

  // Reject DNS hostname in bootstrapEndpoints
  assert.throws(
    () =>
      createContactBundle({
        commonwealthId: 'cw-test',
        charterPubHex: op.publicKeyHex,
        bootstrapEndpoints: ['bootstrap.example.org:49737'],
        signerPrivDerHex: op.privateKeyDerHex,
        signerPubHex: op.publicKeyHex
      }),
    (err) => err instanceof ContactBundleError && err.code === 'DNS_HOSTNAME_FORBIDDEN'
  )

  // Reject DNS hostname in blindRelayEndpoints
  assert.throws(
    () =>
      createContactBundle({
        commonwealthId: 'cw-test',
        charterPubHex: op.publicKeyHex,
        bootstrapEndpoints: ['127.0.0.1:49737'],
        blindRelayEndpoints: ['relay.example.org:49738'],
        signerPrivDerHex: op.privateKeyDerHex,
        signerPubHex: op.publicKeyHex
      }),
    (err) => err instanceof ContactBundleError && err.code === 'DNS_HOSTNAME_FORBIDDEN'
  )

  // Reject DNS hostname injected into an existing bundle object
  const dnsInjected = { ...bundle, bootstrapEndpoints: ['localhost:49737'] }
  assert.throws(
    () => verifyContactBundle(dnsInjected),
    (err) => err instanceof ContactBundleError && err.code === 'DNS_HOSTNAME_FORBIDDEN'
  )

  // Reject untrusted signer
  assert.throws(
    () => verifyContactBundle(bundle, other.publicKeyHex),
    (err) => err instanceof ContactBundleError && err.code === 'UNTRUSTED_SIGNER'
  )

  // Reject payload tamper
  const tampered = { ...bundle, issuedAt: bundle.issuedAt + 1 }
  assert.throws(
    () => verifyContactBundle(tampered, op.publicKeyHex),
    (err) => err instanceof ContactBundleError && err.code === 'INVALID_SIGNATURE'
  )
})

test('ColdBackup encrypts, restores exact tree with 0700 dirs, and rejects wrong passphrase or 1-byte tamper', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-backup-test-'))
  try {
    const src = join(root, 'source')
    const sub = join(src, 'feeds', 'steward')
    const restored = join(root, 'restored')
    await mkdir(sub, { recursive: true })
    await writeFile(join(src, 'bootstrap-config.json'), JSON.stringify({ ok: true }), 'utf8')
    const rawBin = Buffer.from([0x00, 0x01, 0xfe, 0xff, 0x42])
    await writeFile(join(sub, 'state.bin'), rawBin)

    const backupBuf = await createColdBackup({
      sourceDir: src,
      passphrase: 'correct-horse-battery-staple',
      operatorId: 'operator-b'
    })
    assert(Buffer.isBuffer(backupBuf))

    const summary = await restoreColdBackup({
      backupBuffer: backupBuf,
      passphrase: 'correct-horse-battery-staple',
      targetDir: restored
    })
    assert.equal(summary.operatorId, 'operator-b')
    assert.equal(summary.fileCount, 2)

    const restoredStat = await stat(restored)
    assert.equal(restoredStat.mode & 0o777, 0o700)
    const subStat = await stat(join(restored, 'feeds', 'steward'))
    assert.equal(subStat.mode & 0o777, 0o700)

    const restoredJson = await readFile(join(restored, 'bootstrap-config.json'), 'utf8')
    assert.deepEqual(JSON.parse(restoredJson), { ok: true })
    const restoredBin = await readFile(join(restored, 'feeds', 'steward', 'state.bin'))
    assert.deepEqual(restoredBin, rawBin)

    // Wrong passphrase rejected
    await assert.rejects(
      restoreColdBackup({
        backupBuffer: backupBuf,
        passphrase: 'wrong-passphrase',
        targetDir: join(root, 'bad-pass')
      }),
      (err) => err instanceof ColdBackupError && err.code === 'DECRYPTION_FAILED'
    )

    // 1-byte tamper in ciphertext rejected
    const parsed = JSON.parse(backupBuf.toString('utf8'))
    const ct = Buffer.from(parsed.ciphertextBase64, 'base64')
    ct[0] ^= 0x01
    const tamperedBuf = Buffer.from(
      JSON.stringify({ ...parsed, ciphertextBase64: ct.toString('base64') }),
      'utf8'
    )
    await assert.rejects(
      restoreColdBackup({
        backupBuffer: tamperedBuf,
        passphrase: 'correct-horse-battery-staple',
        targetDir: join(root, 'tampered')
      }),
      (err) => err instanceof ColdBackupError && err.code === 'DECRYPTION_FAILED'
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('OperatorMeshNode replicates, serves blind mirror without plaintext, and rotates bootstrap', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-mesh-node-test-'))
  const bs1 = new BootstrapNode({ host: '127.0.0.1', port: 0 })
  const bs2 = new BootstrapNode({ host: '127.0.0.1', port: 0 })
  let nodeA
  let nodeB
  let nodeC

  try {
    await bs1.start()
    await bs2.start()

    nodeA = new OperatorMeshNode({
      nodeId: 'node-a',
      storageDir: join(root, 'node-a'),
      bootstrap: [bs1.endpoint]
    })
    nodeB = new OperatorMeshNode({
      nodeId: 'node-b',
      storageDir: join(root, 'node-b'),
      bootstrap: [bs1.bootstrapEntry]
    })
    await Promise.all([nodeA.start(), nodeB.start()])

    // Verify bootstrap-config.json persisted
    const persistedCfg = JSON.parse(await readFile(join(root, 'node-a', 'bootstrap-config.json'), 'utf8'))
    assert.deepEqual(persistedCfg.bootstrap, [bs1.bootstrapEntry])

    // Replicate sealed correspondence via BlindMirrorStore
    const crypto = require('node:crypto')
    const aliceEd = generateOperatorSigningKeypair()
    const bobX = crypto.generateKeyPairSync('x25519')
    const bobXPubHex = bobX.publicKey.export({ type: 'spki', format: 'der' }).toString('hex')
    const bobXPrivHex = bobX.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('hex')

    const mailFeed = await nodeA.openLocalFeed('mail')
    const mailFeedKey = mailFeed.key.toString('hex')
    const secret = 'Blind mirror plaintext check 4242'
    const sealed = sealCorrespondenceEnvelope({
      senderId: 'alice',
      senderEd25519PubHex: aliceEd.publicKeyHex,
      senderEd25519PrivDerHex: aliceEd.privateKeyDerHex,
      recipientId: 'bob',
      recipientX25519PubDerHex: bobXPubHex,
      plaintext: secret
    })
    await mailFeed.append(sealed)

    const mirrorCore = await nodeB.registerBlindMirror(mailFeedKey)
    await nodeB.waitForFeedLength(mirrorCore, 1)

    const audit = await nodeB.inspectBlindMirrorDisk(mailFeedKey, 'Blind mirror plaintext check')
    assert.equal(audit.containsPlaintext, false)
    assert(audit.totalBytes > 0)

    // Rotate nodeB onto bs2, tear down nodeA & bs1, and verify nodeC gets block from nodeB via bs2
    await nodeA.close()
    nodeA = null
    await bs1.close()

    await nodeB.rotateBootstrap([bs2.endpoint])
    const rotatedCfg = JSON.parse(await readFile(join(root, 'node-b', 'bootstrap-config.json'), 'utf8'))
    assert.deepEqual(rotatedCfg.bootstrap, [bs2.bootstrapEntry])

    nodeC = new OperatorMeshNode({
      nodeId: 'node-c',
      storageDir: join(root, 'node-c'),
      bootstrap: [bs2.bootstrapEntry]
    })
    await nodeC.start()

    const cReplica = await nodeC.openRemoteReplica(mailFeedKey, 'mail')
    const [replicatedSealed] = await nodeC.waitForFeedLength(cReplica, 1)
    const opened = openCorrespondenceEnvelope({
      envelope: replicatedSealed,
      recipientX25519PrivDerHex: bobXPrivHex,
      expectedSenderEd25519PubHex: aliceEd.publicKeyHex
    })
    assert.equal(opened.plaintext, secret)
  } finally {
    if (nodeC) await nodeC.close()
    if (nodeB) await nodeB.close()
    if (nodeA) await nodeA.close()
    await bs2.close()
    await bs1.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('runAllFourDrills executes all four multi-operator survival drills cleanly', async () => {
  const result = await runAllFourDrills()
  assert.equal(result.allPassed, true)
  assert.equal(result.drills.drill1.passed, true)
  assert.equal(result.drills.drill1.founderDestroyed, true)
  assert.equal(result.drills.drill1.clientEEntryReplicatedOnBAndC, true)

  assert.equal(result.drills.drill2.passed, true)
  assert.equal(result.drills.drill2.d1Wiped, true)
  assert.equal(result.drills.drill2.d1SubkeyRevoked, true)
  assert.equal(result.drills.drill2.revokedD1Rejected, true)

  assert.equal(result.drills.drill3.passed, true)
  assert.equal(result.drills.drill3.containsPlaintext, false)
  assert(result.drills.drill3.blindMirrorBytes > 0)
  assert.equal(result.drills.drill3.offlineDeliveryVerified, true)
  assert.equal(result.drills.drill3.revocationsReplicatedToC, true)
  assert.equal(result.drills.drill3.standaloneEd25519StillVerifies, true)

  assert.equal(result.drills.drill4.passed, true)
  assert.equal(result.drills.drill4.tamperRejected, true)
  assert.equal(result.drills.drill4.receivedNewBlockFromC, true)
})
