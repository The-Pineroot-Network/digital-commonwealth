'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { constants } = require('node:buffer')
const { randomBytes } = require('node:crypto')
const { mkdtemp, mkdir, readdir, readFile, rm, stat, truncate, writeFile } = require('node:fs/promises')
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

test('ColdBackup encrypts, restores exact tree with 0700 dirs, and rejects a wrong passphrase or damaged archive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-backup-test-'))
  try {
    const src = join(root, 'source')
    const sub = join(src, 'feeds', 'steward')
    const restored = join(root, 'restored')
    const backupFile = join(root, 'operator-b.cwbackup')
    const passphrase = 'correct-horse-battery-staple'
    await mkdir(sub, { recursive: true })
    await mkdir(join(src, 'empty-dir'))
    await writeFile(join(src, 'bootstrap-config.json'), JSON.stringify({ ok: true }), 'utf8')
    await writeFile(join(src, 'empty.log'), '')
    // Three frames, so that frames can be dropped and swapped below
    const rawBin = randomBytes(2.5 * 1024 * 1024)
    await writeFile(join(sub, 'state.bin'), rawBin)

    const backup = await createColdBackup({ sourceDir: src, outFile: backupFile, passphrase, operatorId: 'operator-b' })
    assert.equal(backup.fileCount, 3)
    const archiveStat = await stat(backupFile)
    assert.equal(archiveStat.mode & 0o777, 0o600)
    assert.equal(archiveStat.size, backup.bytes)
    assert.deepEqual((await readdir(root)).sort(), ['operator-b.cwbackup', 'source'])

    const summary = await restoreColdBackup({ backupFile, passphrase, targetDir: restored })
    assert.equal(summary.operatorId, 'operator-b')
    assert.equal(summary.fileCount, 3)
    assert.equal(summary.manifestSha256, backup.manifestSha256)

    assert.equal((await stat(restored)).mode & 0o777, 0o700)
    assert.equal((await stat(join(restored, 'feeds', 'steward'))).mode & 0o777, 0o700)
    assert.equal((await stat(join(restored, 'feeds', 'steward', 'state.bin'))).mode & 0o777, 0o600)
    assert((await stat(join(restored, 'empty-dir'))).isDirectory())
    assert.equal((await stat(join(restored, 'empty.log'))).size, 0)
    assert.deepEqual(JSON.parse(await readFile(join(restored, 'bootstrap-config.json'), 'utf8')), { ok: true })
    assert((await readFile(join(restored, 'feeds', 'steward', 'state.bin'))).equals(rawBin))

    const good = await readFile(backupFile)
    const sealedLen = 1024 * 1024 + 16
    const body = 14 + good.readUInt32BE(10)
    const frame = (i) => good.subarray(body + i * sealedLen, body + (i + 1) * sealedLen)
    const flip = (at) => {
      const copy = Buffer.from(good)
      copy[at] ^= 0x01
      return copy
    }
    const headerByte = good.indexOf('operator-b')
    const damaged = {
      'first ciphertext byte changed': flip(body),
      'last tag byte changed': flip(good.length - 1),
      'operator name in the header changed': flip(headerByte),
      'last frame cut off': good.subarray(0, body + 2 * sealedLen),
      'cut inside a frame': good.subarray(0, good.length - 100),
      'first two frames swapped': Buffer.concat([good.subarray(0, body), frame(1), frame(0), good.subarray(body + 2 * sealedLen)]),
      'extra bytes at the end': Buffer.concat([good, Buffer.alloc(64)])
    }
    const damagedFile = join(root, 'damaged.cwbackup')
    for (const [what, bytes] of Object.entries(damaged)) {
      await writeFile(damagedFile, bytes)
      const targetDir = join(root, 'damaged')
      await assert.rejects(
        restoreColdBackup({ backupFile: damagedFile, passphrase, targetDir }),
        (err) => err instanceof ColdBackupError && err.code === 'DECRYPTION_FAILED',
        what
      )
      await assert.rejects(stat(targetDir), { code: 'ENOENT' }, `${what}: nothing may be written`)
    }
    await writeFile(damagedFile, good.subarray(0, body))
    await assert.rejects(
      restoreColdBackup({ backupFile: damagedFile, passphrase, targetDir: join(root, 'damaged') }),
      (err) => err instanceof ColdBackupError && err.code === 'INVALID_BACKUP_FORMAT'
    )
    await assert.rejects(
      restoreColdBackup({ backupFile, passphrase: 'wrong-passphrase', targetDir: join(root, 'bad-pass') }),
      (err) => err instanceof ColdBackupError && err.code === 'DECRYPTION_FAILED'
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('ColdBackup handles a node larger than the longest Node.js string', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-backup-large-'))
  try {
    const src = join(root, 'source')
    const size = 560 * 1024 * 1024
    assert(size > constants.MAX_STRING_LENGTH)
    await mkdir(src)
    await writeFile(join(src, 'large.blob'), 'start')
    await truncate(join(src, 'large.blob'), size)
    const backupFile = join(root, 'large.cwbackup')
    const backup = await createColdBackup({ sourceDir: src, outFile: backupFile, passphrase: 'large', operatorId: 'operator-b' })
    assert(backup.bytes > size)
    const restored = join(root, 'restored')
    await restoreColdBackup({ backupFile, passphrase: 'large', targetDir: restored })
    assert.equal((await stat(join(restored, 'large.blob'))).size, size)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('ColdBackup restores version 1 archives', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-backup-v1-'))
  try {
    const backupFile = join(__dirname, 'fixtures', 'v1.cwbackup')
    const targetDir = join(root, 'restored')
    const summary = await restoreColdBackup({ backupFile, passphrase: 'v1-passphrase', targetDir })
    assert.equal(summary.operatorId, 'operator-a')
    assert.equal(summary.fileCount, 1)
    assert.equal(await readFile(join(targetDir, 'feeds', 'steward.log'), 'utf8'), 'version 1 archive')
    await assert.rejects(
      restoreColdBackup({ backupFile, passphrase: 'wrong', targetDir: join(root, 'bad-pass') }),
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
