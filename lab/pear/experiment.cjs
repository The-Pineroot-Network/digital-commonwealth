const assert = require('node:assert/strict')
const { execFileSync, fork } = require('node:child_process')
const { createHash } = require('node:crypto')
const { Resolver } = require('node:dns/promises')
const { mkdtemp, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const peers = new Set()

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
  const resolver = new Resolver({ timeout: 500, tries: 1 })
  let dnsError
  await assert.rejects(resolver.resolve4('example.com'), error => {
    dnsError = error.code
    return ['ECONNREFUSED', 'ETIMEOUT'].includes(dnsError)
  })
  report('isolation', { interfaces: ['lo'], ipv4Routes: 0, ipv6Routes: 0, dnsError })
}

async function start(name, config) {
  const child = fork(join(__dirname, 'peer.cjs'))
  const exited = new Promise(resolve => child.once('exit', (code, signal) => {
    peers.delete(child)
    resolve({ code, signal })
  }))
  peers.add(child)
  const ready = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${name} did not become ready`)), 20000)
    child.once('message', details => {
      clearTimeout(timeout)
      resolve(details)
    })
    child.once('error', reject)
    exited.then(exit => {
      clearTimeout(timeout)
      reject(new Error(`${name} exited before reporting readiness: ${JSON.stringify(exit)}`))
    })
  })
  child.send(config)
  const details = await ready
  assert.equal(details.address.host, '127.0.0.1')
  report(name, { pid: child.pid, ...details })
  return { child, exited, ...details }
}

async function stop(name, peer, signal) {
  if (signal) peer.child.kill(signal)
  else peer.child.disconnect()
  const timeout = setTimeout(() => peer.child.kill('SIGKILL'), 10000)
  const exit = await peer.exited.finally(() => clearTimeout(timeout))
  assert.deepEqual(exit, { code: signal ? null : 0, signal: signal || null })
  report(name, exit)
}

function checkReplica(peer, publisher, expected, { empty }) {
  assert.equal(peer.key, publisher.key)
  assert.equal(peer.writable, false)
  assert.equal(peer.startsEmpty, empty)
  assert.equal(peer.lengthBeforeNetwork, empty ? 0 : expected.length)
  assert.deepEqual(peer.connections, empty ? [publisher.publicKey] : [])
  assert.deepEqual(peer.state, expected)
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
  const root = await mkdtemp(join(tmpdir(), 'commonwealth-pear-'))
  try {
    const records = ['Hello, Commonwealth.', 'State update 1', 'State update 2']
    const original = await start('original-bootstrap', { mode: 'bootstrap', port: 49737 })
    const writerStorage = join(root, 'writer')
    const writer = await start('founding-writer', {
      mode: 'writer', bootstrap: original.address, storage: writerStorage, records
    })
    assert(writer.startsEmpty)
    assert.equal(writer.lengthBeforeNetwork, 0)
    assert.deepEqual(writer.state.sha256,
      records.map(record => createHash('sha256').update(record).digest('hex')))
    const names = ['replica-b', 'replica-c']
    const activeReplicas = new Map()
    for (const name of names) {
      const replica = await start(`${name}-initial-download`, {
        mode: 'read', bootstrap: original.address, storage: join(root, name), key: writer.key
      })
      checkReplica(replica, writer, writer.state, { empty: true })
      activeReplicas.set(name, replica)
    }

    await stop('founding-writer-removed', writer, 'SIGKILL')
    await rm(writerStorage, { recursive: true })
    await stop('original-bootstrap-removed', original, 'SIGKILL')
    for (const [name, replica] of activeReplicas) {
      await stop(`${name}-close`, replica)
    }

    const replacement = await start('replacement-bootstrap', { mode: 'bootstrap', port: 49738 })
    const control = await start('empty-control', {
      mode: 'empty-control', bootstrap: replacement.address, storage: join(root, 'negative'), key: writer.key
    })
    assert.equal(control.startsEmpty, true)
    assert.equal(control.lengthBeforeNetwork, 0)
    assert.equal(control.writable, false)
    await stop('empty-control-close', control)

    for (const name of names) {
      const replica = await start(`${name}-restarted`, {
        mode: 'serve', bootstrap: replacement.address, storage: join(root, name), key: writer.key
      })
      checkReplica(replica, writer, writer.state, { empty: false })
      assert.notEqual(replica.publicKey, writer.publicKey)
      const client = await start(`${name}-clean-client`, {
        mode: 'read', bootstrap: replacement.address, key: writer.key,
        storage: join(root, `${name}-fresh-client`)
      })
      checkReplica(client, replica, writer.state, { empty: true })
      await stop(`${name}-clean-client-close`, client)
      await stop(`${name}-retire`, replica)
    }
    await stop('replacement-bootstrap-close', replacement)
    report('result', { retainedReplicas: 2, cleanRecoveries: 2, verifiedBlocks: writer.state.length })
  } finally {
    for (const child of peers) child.kill('SIGKILL')
    await rm(root, { recursive: true, force: true })
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
