'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const dgram = require('node:dgram')
const { spawn } = require('node:child_process')
const { mkdtemp, readdir, readFile, rm, stat } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

const { verifyContactBundle } = require('../packages/mesh')
const Hypercore = require('hypercore')

const DAEMON_PATH = resolve(__dirname, '../cli/operator_daemon.js')

function spawnDaemon(args, envOverrides = {}) {
  const child = spawn(process.execPath, [DAEMON_PATH, ...args], {
    env: { ...process.env, ...envOverrides },
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })

  const readyPromise = new Promise((resolveReady, rejectReady) => {
    let buffer = ''
    const timer = setTimeout(() => {
      rejectReady(new Error(`Timed out waiting for operator_ready. stderr: ${stderr}`))
    }, 15000)

    const onExit = (code, signal) => {
      clearTimeout(timer)
      rejectReady(new Error(`Daemon exited before ready (code=${code}, signal=${signal}). stderr: ${stderr}`))
    }

    child.once('exit', onExit)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
          const parsed = JSON.parse(trimmed)
          if (parsed && parsed.event === 'operator_ready') {
            clearTimeout(timer)
            child.removeListener('exit', onExit)
            resolveReady(parsed)
            return
          }
        } catch {
          // Ignore non-JSON lines if any.
        }
      }
    })
  })

  const stop = () =>
    new Promise((resolveExit, rejectExit) => {
      if (child.exitCode !== null) {
        resolveExit({ code: child.exitCode, signal: child.signalCode })
        return
      }
      const timer = setTimeout(() => {
        child.kill('SIGKILL')
        rejectExit(new Error(`Timed out waiting for clean SIGTERM exit. stderr: ${stderr}`))
      }, 10000)

      child.once('exit', (code, signal) => {
        clearTimeout(timer)
        resolveExit({ code, signal })
      })
      child.kill('SIGTERM')
    })

  return { child, readyPromise, stop, getStderr: () => stderr }
}

async function directoryContainsBytes(dirPath, needle) {
  let entries
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch (err) {
    if (err && err.code === 'ENOENT') return false
    throw err
  }
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name)
    if (entry.isDirectory()) {
      if (await directoryContainsBytes(fullPath, needle)) return true
    } else if (entry.isFile()) {
      const content = await readFile(fullPath)
      if (content.includes(needle)) return true
    }
  }
  return false
}

async function pollUntil(fn, timeoutMs = 12000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  return false
}

async function extractStartedAtTimestamps(dirPath, found = new Set()) {
  let entries
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch (err) {
    if (err && err.code === 'ENOENT') return found
    throw err
  }
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name)
    if (entry.isDirectory()) {
      await extractStartedAtTimestamps(fullPath, found)
    } else if (entry.isFile()) {
      const content = await readFile(fullPath, 'utf8')
      const matches = content.matchAll(/"startedAt":"([^"]+)"/g)
      for (const match of matches) {
        found.add(match[1])
      }
    }
  }
  return found
}

function runDaemonExpectFailure(args, envOverrides = {}) {
  return new Promise((resolveExit, rejectExit) => {
    const child = spawn(process.execPath, [DAEMON_PATH, ...args], {
      env: { ...process.env, ...envOverrides },
      stdio: ['ignore', 'pipe', 'pipe']
    })

    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      rejectExit(new Error(`Timed out waiting for expected failure exit. stderr: ${stderr}`))
    }, 10000)

    child.once('exit', (code, signal) => {
      clearTimeout(timer)
      resolveExit({ code, signal, stderr })
    })
  })
}

function allocateFreeUdpPort() {
  return new Promise((resolvePort, rejectPort) => {
    const socket = dgram.createSocket('udp4')
    socket.once('error', (err) => {
      socket.close()
      rejectPort(err)
    })
    socket.bind(0, '127.0.0.1', () => {
      const { port } = socket.address()
      socket.close((closeErr) => {
        if (closeErr) rejectPort(closeErr)
        else resolvePort(port)
      })
    })
  })
}

test('operator_daemon starts, verifies bundle/permissions, peers over UDP, exits cleanly and reloads identity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-operator-daemon-test-'))
  const dir1 = join(root, 'op1')
  const dir2 = join(root, 'op2')

  let proc1 = null
  let proc2 = null
  let proc1Restart = null

  try {
    proc1 = spawnDaemon([
      '--operator-id',
      'op-1',
      '--commonwealth-id',
      'cw-loopback-test',
      '--data-dir',
      dir1,
      '--bind-host',
      '127.0.0.1',
      '--udp-port',
      '0'
    ])
    const ready1 = await proc1.readyPromise
    assert.equal(ready1.event, 'operator_ready')
    assert.equal(ready1.operatorId, 'op-1')
    assert.match(ready1.bindEndpoint, /^127\.0\.0\.1:\d+$/)
    assert.equal(ready1.advertisedEndpoint, ready1.bindEndpoint)
    assert.match(ready1.operatorPubHex, /^[0-9a-f]{64}$/)
    assert.match(ready1.heartbeatFeedKeyHex, /^[0-9a-f]{64}$/)

    const identityStat = await stat(join(dir1, 'operator-identity.json'))
    assert.equal(identityStat.mode & 0o777, 0o600)

    const bundleRaw = await readFile(ready1.contactBundlePath, 'utf8')
    const bundleJson = JSON.parse(bundleRaw)
    for (const forbidden of ['privateKey', 'privateKeyDerHex', 'secretKey', 'signerPrivDerHex']) {
      assert.equal(Object.hasOwn(bundleJson, forbidden), false)
      assert.equal(bundleRaw.includes(forbidden), false)
    }

    const verified = verifyContactBundle(bundleJson, ready1.operatorPubHex)
    assert.equal(verified.valid, true)
    assert.deepEqual(verified.bootstrapEndpoints, [ready1.advertisedEndpoint])

    proc2 = spawnDaemon([
      '--operator-id',
      'op-2',
      '--commonwealth-id',
      'cw-loopback-test',
      '--data-dir',
      dir2,
      '--bind-host',
      '127.0.0.1',
      '--udp-port',
      '0',
      '--peers',
      ready1.bindEndpoint,
      '--mirror-feeds',
      ready1.heartbeatFeedKeyHex
    ])
    const ready2 = await proc2.readyPromise
    assert.equal(ready2.event, 'operator_ready')
    assert.equal(ready2.operatorId, 'op-2')

    const mirrorDir = join(dir2, 'mesh', 'mirrors', ready1.heartbeatFeedKeyHex)
    const replicated = await pollUntil(() =>
      directoryContainsBytes(mirrorDir, Buffer.from(ready1.operatorPubHex, 'utf8'))
    )
    assert.equal(replicated, true, 'expected op-2 blind mirror to replicate op-1 heartbeat over loopback UDP')

    const exit2 = await proc2.stop()
    proc2 = null
    assert.equal(exit2.code, 0)

    const exit1 = await proc1.stop()
    proc1 = null
    assert.equal(exit1.code, 0)

    proc1Restart = spawnDaemon([
      '--operator-id',
      'op-1',
      '--commonwealth-id',
      'cw-loopback-test',
      '--data-dir',
      dir1,
      '--bind-host',
      '127.0.0.1',
      '--udp-port',
      '0'
    ])
    const ready1b = await proc1Restart.readyPromise
    assert.equal(ready1b.operatorPubHex, ready1.operatorPubHex)
    assert.equal(ready1b.heartbeatFeedKeyHex, ready1.heartbeatFeedKeyHex)

    const exit1b = await proc1Restart.stop()
    proc1Restart = null
    assert.equal(exit1b.code, 0)
  } finally {
    if (proc2) await proc2.stop().catch(() => {})
    if (proc1) await proc1.stop().catch(() => {})
    if (proc1Restart) await proc1Restart.stop().catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
})

test('3-node topology: 2 public bootstraps + 1 outbound-only CGNAT node survives 1-day power outage and catches up missed Hypercore blocks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-3node-outage-test-'))
  const dirA = join(root, 'op-a')
  const dirB = join(root, 'op-b')
  const dirC = join(root, 'op-c')
  const dirInvalid = join(root, 'op-invalid')

  let procA = null
  let procB = null
  let procC = null

  try {
    procA = spawnDaemon([
      '--operator-id',
      'op-a',
      '--commonwealth-id',
      'cw-3node-test',
      '--data-dir',
      dirA,
      '--bind-host',
      '127.0.0.1',
      '--udp-port',
      '0'
    ])
    const readyA = await procA.readyPromise
    assert.equal(readyA.outboundOnly, false)
    assert.match(readyA.bindEndpoint, /^127\.0\.0\.1:\d+$/)
    const opAPort = readyA.bindEndpoint.split(':')[1]

    procB = spawnDaemon([
      '--operator-id',
      'op-b',
      '--commonwealth-id',
      'cw-3node-test',
      '--data-dir',
      dirB,
      '--bind-host',
      '127.0.0.1',
      '--udp-port',
      '0',
      '--peers',
      readyA.bindEndpoint
    ])
    const readyB = await procB.readyPromise
    assert.equal(readyB.outboundOnly, false)
    assert.match(readyB.bindEndpoint, /^127\.0\.0\.1:\d+$/)

    const invalidResult = await runDaemonExpectFailure(['--outbound-only', '--data-dir', dirInvalid])
    assert.notEqual(invalidResult.code, 0)
    assert.match(invalidResult.stderr, /outbound-only/i)

    const peerList = `${readyA.bindEndpoint},${readyB.bindEndpoint}`
    const mirrorList = `${readyA.heartbeatFeedKeyHex},${readyB.heartbeatFeedKeyHex}`

    procC = spawnDaemon([
      '--operator-id',
      'op-c',
      '--commonwealth-id',
      'cw-3node-test',
      '--data-dir',
      dirC,
      '--outbound-only',
      '--peers',
      peerList,
      '--mirror-feeds',
      mirrorList
    ])
    const readyC = await procC.readyPromise
    assert.equal(readyC.event, 'operator_ready')
    assert.equal(readyC.operatorId, 'op-c')
    assert.equal(readyC.outboundOnly, true)
    assert.equal(readyC.bindEndpoint, null)
    assert.equal(readyC.advertisedEndpoint, null)

    const bundleCRaw = await readFile(readyC.contactBundlePath, 'utf8')
    const bundleCJson = JSON.parse(bundleCRaw)
    const verifiedC = verifyContactBundle(bundleCJson, readyC.operatorPubHex)
    assert.equal(verifiedC.valid, true)
    assert.deepEqual(verifiedC.bootstrapEndpoints, [readyA.bindEndpoint, readyB.bindEndpoint])

    const mirrorDirA = join(dirC, 'mesh', 'mirrors', readyA.heartbeatFeedKeyHex)
    const mirrorDirB = join(dirC, 'mesh', 'mirrors', readyB.heartbeatFeedKeyHex)

    const initialReplicatedA = await pollUntil(() =>
      directoryContainsBytes(mirrorDirA, Buffer.from(readyA.operatorPubHex, 'utf8'))
    )
    assert.equal(initialReplicatedA, true, 'expected op-c to mirror initial op-a heartbeat')

    const initialReplicatedB = await pollUntil(() =>
      directoryContainsBytes(mirrorDirB, Buffer.from(readyB.operatorPubHex, 'utf8'))
    )
    assert.equal(initialReplicatedB, true, 'expected op-c to mirror initial op-b heartbeat')

    // Simulate power outage on op-c while op-a and op-b maintain 2-of-3 quorum.
    const exitCOutage = await procC.stop()
    procC = null
    assert.equal(exitCOutage.code, 0)

    const beforeTimestamps = await extractStartedAtTimestamps(mirrorDirA)
    assert.equal(beforeTimestamps.size, 1)

    // Ensure distinct startedAt timestamp before op-a appends block 2 while op-c is offline.
    await new Promise((r) => setTimeout(r, 25))
    const exitARestart = await procA.stop()
    procA = null
    assert.equal(exitARestart.code, 0)

    procA = spawnDaemon([
      '--operator-id',
      'op-a',
      '--commonwealth-id',
      'cw-3node-test',
      '--data-dir',
      dirA,
      '--bind-host',
      '127.0.0.1',
      '--udp-port',
      opAPort,
      '--peers',
      readyB.bindEndpoint
    ])
    const readyA2 = await procA.readyPromise
    assert.equal(readyA2.bindEndpoint, readyA.bindEndpoint)
    assert.equal(readyA2.heartbeatFeedKeyHex, readyA.heartbeatFeedKeyHex)

    // Restore power to op-c against the same data-dir.
    procC = spawnDaemon([
      '--operator-id',
      'op-c',
      '--commonwealth-id',
      'cw-3node-test',
      '--data-dir',
      dirC,
      '--outbound-only',
      '--peers',
      peerList,
      '--mirror-feeds',
      mirrorList
    ])
    const readyC2 = await procC.readyPromise
    assert.equal(readyC2.outboundOnly, true)
    assert.equal(readyC2.operatorPubHex, readyC.operatorPubHex)

    const caughtUp = await pollUntil(async () => {
      const timestamps = await extractStartedAtTimestamps(mirrorDirA)
      return timestamps.size >= 2
    }, 15000)
    assert.equal(caughtUp, true, 'expected op-c to fast-forward missed Hypercore block from op-a after outage')

    const exitC = await procC.stop()
    procC = null
    assert.equal(exitC.code, 0)

    const exitB = await procB.stop()
    procB = null
    assert.equal(exitB.code, 0)

    const exitA = await procA.stop()
    procA = null
    assert.equal(exitA.code, 0)

    // Verify exact Hypercore replica state on disk after clean shutdown.
    const replicaCore = new Hypercore(
      Hypercore.defaultStorage(mirrorDirA, { allowBackup: true }),
      Buffer.from(readyA.heartbeatFeedKeyHex, 'hex'),
      { valueEncoding: 'binary' }
    )
    try {
      await replicaCore.ready()
      assert.equal(replicaCore.length, 2)
      assert.equal(replicaCore.contiguousLength, 2)
      const block0 = JSON.parse((await replicaCore.get(0)).toString('utf8'))
      const block1 = JSON.parse((await replicaCore.get(1)).toString('utf8'))
      assert.equal(block0.operatorId, 'op-a')
      assert.equal(block1.operatorId, 'op-a')
      assert.notEqual(block0.startedAt, block1.startedAt)
    } finally {
      await replicaCore.close()
    }
  } finally {
    if (procC) await procC.stop().catch(() => {})
    if (procB) await procB.stop().catch(() => {})
    if (procA) await procA.stop().catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
})

test('public operator_daemon binds explicit --swarm-port and replicates BlindMirrorStore to an --outbound-only peer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-swarm-port-test-'))
  const dirPub = join(root, 'op-pub')
  const dirOut = join(root, 'op-out')
  const dirConflict = join(root, 'op-conflict')

  let procPub = null
  let procOut = null

  try {
    const udpPort = await allocateFreeUdpPort()
    let swarmPort = await allocateFreeUdpPort()
    while (swarmPort === udpPort) {
      swarmPort = await allocateFreeUdpPort()
    }

    const conflictResult = await runDaemonExpectFailure([
      '--udp-port',
      String(udpPort),
      '--swarm-port',
      String(udpPort),
      '--data-dir',
      dirConflict
    ])
    assert.notEqual(conflictResult.code, 0)
    assert.match(conflictResult.stderr, /swarm-port must differ from udp-port/)

    procPub = spawnDaemon([
      '--operator-id',
      'op-pub',
      '--commonwealth-id',
      'cw-swarm-port-test',
      '--data-dir',
      dirPub,
      '--bind-host',
      '127.0.0.1',
      '--udp-port',
      String(udpPort),
      '--swarm-port',
      String(swarmPort)
    ])
    const readyPub = await procPub.readyPromise
    assert.equal(readyPub.event, 'operator_ready')
    assert.equal(readyPub.outboundOnly, false)
    assert.equal(readyPub.bindEndpoint, `127.0.0.1:${udpPort}`)
    assert.equal(readyPub.swarmEndpoint, `127.0.0.1:${swarmPort}`)

    procOut = spawnDaemon([
      '--operator-id',
      'op-out',
      '--commonwealth-id',
      'cw-swarm-port-test',
      '--data-dir',
      dirOut,
      '--outbound-only',
      '--peers',
      readyPub.bindEndpoint,
      '--mirror-feeds',
      readyPub.heartbeatFeedKeyHex
    ])
    const readyOut = await procOut.readyPromise
    assert.equal(readyOut.event, 'operator_ready')
    assert.equal(readyOut.outboundOnly, true)
    assert.equal(readyOut.swarmEndpoint, null)

    const mirrorDir = join(dirOut, 'mesh', 'mirrors', readyPub.heartbeatFeedKeyHex)
    const replicated = await pollUntil(() =>
      directoryContainsBytes(mirrorDir, Buffer.from(readyPub.operatorPubHex, 'utf8'))
    )
    assert.equal(replicated, true, 'expected outbound-only peer to replicate BlindMirrorStore over fixed swarmPort')

    const exitOut = await procOut.stop()
    procOut = null
    assert.equal(exitOut.code, 0)

    const exitPub = await procPub.stop()
    procPub = null
    assert.equal(exitPub.code, 0)
  } finally {
    if (procOut) await procOut.stop().catch(() => {})
    if (procPub) await procPub.stop().catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
})
