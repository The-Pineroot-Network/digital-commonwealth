'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { mkdtemp, readdir, readFile, rm, stat } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

const { verifyContactBundle } = require('../packages/mesh')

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
