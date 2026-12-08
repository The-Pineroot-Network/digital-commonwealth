const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { mkdir, readdir } = require('node:fs/promises')
const Hypercore = require('hypercore')
const HyperDHT = require('hyperdht')
const Hyperswarm = require('hyperswarm')

let core
let dht
let swarm

async function blocks({ wait, timeout }) {
  const first = await core.get(0, { wait, timeout })
  assert(first, 'the core must contain its first block')
  const data = [first]
  const length = core.length
  for (let index = 1; index < length; index++) {
    const block = await core.get(index, { wait, timeout })
    assert(block, `the core must contain block ${index}`)
    data.push(block)
  }
  return {
    length,
    treeHash: (await core.treeHash(length)).toString('hex'),
    sha256: data.map(block => createHash('sha256').update(block).digest('hex'))
  }
}

async function run({ mode, port, bootstrap, storage, key, records }) {
  if (mode === 'bootstrap') {
    dht = HyperDHT.bootstrapper(port, '127.0.0.1', { host: '127.0.0.1' })
    await dht.fullyBootstrapped()
    assert.equal(dht.ephemeral, false)
    return { address: dht.address() }
  }

  await mkdir(storage, { recursive: true })
  const startsEmpty = (await readdir(storage)).length === 0
  core = new Hypercore(storage, key ? Buffer.from(key, 'hex') : null)
  await core.ready()
  const lengthBeforeNetwork = core.length
  const details = { startsEmpty, lengthBeforeNetwork, writable: core.writable }
  const server = mode === 'writer' || mode === 'serve'
  if (mode === 'writer') {
    assert.equal(core.writable, true)
    await core.append(records.map(record => Buffer.from(record)))
  } else {
    assert.equal(core.writable, false)
  }

  // Read retained state before creating a swarm or attaching a replication socket.
  if (server) details.state = await blocks({ wait: false })
  if (mode === 'serve') {
    await assert.rejects(core.append(Buffer.from('Read-only write control')), { code: 'SESSION_NOT_WRITABLE' })
    details.appendError = 'SESSION_NOT_WRITABLE'
  }

  dht = new HyperDHT({ host: '127.0.0.1', port: [0, 0], bootstrap: [bootstrap], ephemeral: true })
  swarm = new Hyperswarm({ dht })
  const connections = new Set()
  swarm.on('connection', socket => {
    connections.add(socket.remotePublicKey.toString('hex'))
    core.replicate(socket)
  })
  const discovery = swarm.join(core.discoveryKey, { server, client: !server })

  if (server) {
    assert.equal(await discovery.flushed(), true)
  } else if (mode === 'empty-control') {
    await assert.rejects(core.get(0, { timeout: 2000 }), { code: 'REQUEST_TIMEOUT' })
    assert.equal(connections.size, 0)
    assert.equal(core.length, 0)
    details.error = 'REQUEST_TIMEOUT'
  } else {
    details.state = await blocks({ wait: true, timeout: 10000 })
  }
  return {
    ...details,
    address: dht.address(),
    key: core.key.toString('hex'),
    publicKey: swarm.keyPair.publicKey.toString('hex'),
    connections: [...connections]
  }
}

process.once('message', async config => {
  try {
    process.send(await run(config))
  } catch (error) {
    console.error(config.mode, error)
    process.exit(1)
  }
})

process.once('disconnect', async () => {
  try {
    if (swarm) await swarm.destroy()
    else if (dht) await dht.destroy()
    if (core) await core.close()
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
})
