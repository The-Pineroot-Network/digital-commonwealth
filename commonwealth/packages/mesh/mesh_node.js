'use strict'

const { mkdirSync, writeFileSync } = require('node:fs')
const { mkdir, readdir, readFile, writeFile } = require('node:fs/promises')
const { join } = require('node:path')
const Hypercore = require('hypercore')
const HyperDHT = require('hyperdht')
const Hyperswarm = require('hyperswarm')
const { tuneDhtSocketBuffers } = require('./bootstrap')
const { ContactBundleError, parseNumericEndpoint } = require('./contact_bundle')

class MeshNodeError extends Error {
  constructor(code, message = code) {
    super(message)
    this.name = 'MeshNodeError'
    this.code = code
  }
}

function parseBootstrapList(bootstrap) {
  if (!Array.isArray(bootstrap) || bootstrap.length === 0) {
    throw new ContactBundleError('MISSING_BOOTSTRAP_ENDPOINTS', 'bootstrap must be a non-empty array of numeric endpoints')
  }
  return bootstrap.map((entry) => {
    const parsed = parseNumericEndpoint(entry)
    return { host: parsed.host, port: parsed.port }
  })
}

async function walkAllFiles(dir) {
  const out = []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (err) {
    if (err && err.code === 'ENOENT') return out
    throw err
  }
  for (const entry of entries) {
    const absPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...(await walkAllFiles(absPath)))
    } else if (entry.isFile()) {
      out.push(absPath)
    }
  }
  return out
}

class BlindMirrorStore {
  constructor(node) {
    this.node = node
    this.mirrors = new Map()
  }

  get mirrorsDir() {
    return join(this.node.storageDir, 'mirrors')
  }

  async registerBlindMirror(feedKeyHex) {
    if (typeof feedKeyHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(feedKeyHex)) {
      throw new MeshNodeError('INVALID_FEED_KEY', 'feedKeyHex must be a 64-character hex string')
    }
    const normalizedKey = feedKeyHex.toLowerCase()
    if (this.mirrors.has(normalizedKey)) {
      return this.mirrors.get(normalizedKey)
    }

    const mirrorDir = join(this.mirrorsDir, normalizedKey)
    await mkdir(mirrorDir, { recursive: true, mode: 0o700 })

    // Open with binary encoding and allowBackup so the mirror never parses
    // application schemas or holds decryption keys, and supports cold backup.
    const core = new Hypercore(
      Hypercore.defaultStorage(mirrorDir, { allowBackup: true }),
      Buffer.from(normalizedKey, 'hex'),
      { valueEncoding: 'binary' }
    )
    await core.ready()

    core.on('append', () => {
      if (!core.closed && core.length > 0) {
        core.download({ start: 0, end: core.length })
      }
    })

    this.mirrors.set(normalizedKey, core)
    this.node._replicateCoreOnExistingSockets(core)

    if (this.node.swarm) {
      const discovery = this.node.swarm.join(core.discoveryKey, { server: true, client: true })
      await discovery.flushed()
      await this.node.swarm.flush()
    }

    await core.update({ wait: false }).catch(() => {})
    if (core.length > 0 && typeof core.download === 'function') {
      const range = core.download({ start: 0, end: core.length })
      let timer = null
      try {
        await Promise.race([
          range.done().catch(() => {}),
          new Promise((resolve) => {
            timer = setTimeout(resolve, 4000)
          })
        ])
      } finally {
        if (timer) clearTimeout(timer)
        if (typeof range.destroy === 'function') {
          range.destroy()
        }
      }
    }

    return core
  }

  async inspectBlindMirrorDisk(feedKeyHex, searchSubstring) {
    if (typeof feedKeyHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(feedKeyHex)) {
      throw new MeshNodeError('INVALID_FEED_KEY', 'feedKeyHex must be a 64-character hex string')
    }
    if (typeof searchSubstring !== 'string' || searchSubstring.length === 0) {
      throw new MeshNodeError('INVALID_ARGUMENT', 'searchSubstring must be a non-empty string')
    }

    const normalizedKey = feedKeyHex.toLowerCase()
    const mirrorDir = join(this.mirrorsDir, normalizedKey)
    const files = await walkAllFiles(mirrorDir)
    const needle = Buffer.from(searchSubstring, 'utf8')

    let totalBytes = 0
    let containsPlaintext = false

    for (const filePath of files) {
      const buf = await readFile(filePath)
      totalBytes += buf.length
      if (buf.includes(needle)) {
        containsPlaintext = true
      }
    }

    return {
      fileCount: files.length,
      totalBytes,
      containsPlaintext
    }
  }
}

class OperatorMeshNode {
  constructor({ nodeId, storageDir, bootstrap, swarmPort = 0, swarmHost = null, firewalled = true }) {
    if (typeof nodeId !== 'string' || !nodeId.trim()) {
      throw new MeshNodeError('INVALID_ARGUMENT', 'nodeId must be a non-empty string')
    }
    if (typeof storageDir !== 'string' || !storageDir) {
      throw new MeshNodeError('INVALID_ARGUMENT', 'storageDir must be a non-empty path')
    }
    if (!Number.isInteger(swarmPort) || swarmPort < 0 || swarmPort > 65535) {
      throw new MeshNodeError('INVALID_ARGUMENT', 'swarmPort must be an integer 0..65535')
    }

    this.nodeId = nodeId
    this.storageDir = storageDir
    this.bootstrap = parseBootstrapList(bootstrap)
    this.swarmPort = swarmPort
    this.swarmHost = swarmHost || null
    this.firewalled = firewalled !== false
    this.swarm = null
    this.started = false
    this.closed = false

    this.localFeeds = new Map()
    this.remoteReplicas = new Map()
    this.activeSockets = new Set()
    this.replicatedSocketsByCore = new WeakMap()
    this.blindMirrorStore = new BlindMirrorStore(this)

    mkdirSync(this.storageDir, { recursive: true, mode: 0o700 })
    this._persistBootstrapConfigSync()
  }

  get bootstrapConfigPath() {
    return join(this.storageDir, 'bootstrap-config.json')
  }

  _persistBootstrapConfigSync() {
    const payload = {
      nodeId: this.nodeId,
      updatedAt: new Date().toISOString(),
      bootstrap: this.bootstrap
    }
    writeFileSync(this.bootstrapConfigPath, JSON.stringify(payload, null, 2), { mode: 0o600 })
  }

  async _persistBootstrapConfig() {
    const payload = {
      nodeId: this.nodeId,
      updatedAt: new Date().toISOString(),
      bootstrap: this.bootstrap
    }
    await writeFile(this.bootstrapConfigPath, JSON.stringify(payload, null, 2), { mode: 0o600 })
  }

  _allManagedCores() {
    return [
      ...this.localFeeds.values(),
      ...this.remoteReplicas.values(),
      ...this.blindMirrorStore.mirrors.values()
    ]
  }

  _replicateCoreToSocket(core, socket) {
    if (core.closed || socket.destroyed) return
    let seen = this.replicatedSocketsByCore.get(core)
    if (!seen) {
      seen = new WeakSet()
      this.replicatedSocketsByCore.set(core, seen)
    }
    if (seen.has(socket)) return
    seen.add(socket)
    core.replicate(socket)
  }

  _replicateCoreOnExistingSockets(core) {
    for (const socket of this.activeSockets) {
      this._replicateCoreToSocket(core, socket)
    }
  }

  _attachSwarmListeners(swarm) {
    swarm.on('connection', (socket) => {
      // Prevent ECONNRESET during peer teardown or bootstrap rotation from crashing the process.
      socket.on('error', () => {})
      this.activeSockets.add(socket)
      socket.once('close', () => {
        this.activeSockets.delete(socket)
      })
      for (const core of this._allManagedCores()) {
        this._replicateCoreToSocket(core, socket)
      }
    })
  }

  async _createSwarm() {
    if (!this.firewalled && this.swarmPort > 0) {
      const dht = new HyperDHT({
        bootstrap: this.bootstrap,
        port: this.swarmPort,
        host: this.swarmHost || '0.0.0.0',
        firewalled: false,
        anyPort: false
      })
      await dht.ready()
      return new Hyperswarm({ dht })
    }
    return new Hyperswarm({ bootstrap: this.bootstrap })
  }

  async start() {
    if (this.closed) {
      throw new MeshNodeError('NODE_CLOSED', `OperatorMeshNode ${this.nodeId} is already closed`)
    }
    if (this.started && this.swarm) return

    await mkdir(this.storageDir, { recursive: true, mode: 0o700 })
    await mkdir(join(this.storageDir, 'feeds'), { recursive: true, mode: 0o700 })
    await mkdir(join(this.storageDir, 'replicas'), { recursive: true, mode: 0o700 })
    await mkdir(join(this.storageDir, 'mirrors'), { recursive: true, mode: 0o700 })
    await this._persistBootstrapConfig()

    this.swarm = await this._createSwarm()
    if (this.swarm.dht && typeof this.swarm.dht.ready === 'function') {
      await this.swarm.dht.ready()
    }
    tuneDhtSocketBuffers(this.swarm.dht)
    this._attachSwarmListeners(this.swarm)
    this.started = true
  }

  async openLocalFeed(name, { valueEncoding = 'json' } = {}) {
    if (!this.started || !this.swarm) {
      throw new MeshNodeError('NODE_NOT_STARTED', `OperatorMeshNode ${this.nodeId} must be started first`)
    }
    if (typeof name !== 'string' || !name.trim()) {
      throw new MeshNodeError('INVALID_ARGUMENT', 'feed name must be a non-empty string')
    }
    if (this.localFeeds.has(name)) {
      return this.localFeeds.get(name)
    }

    const feedDir = join(this.storageDir, 'feeds', name)
    await mkdir(feedDir, { recursive: true, mode: 0o700 })

    const core = new Hypercore(
      Hypercore.defaultStorage(feedDir, { allowBackup: true }),
      { valueEncoding }
    )
    await core.ready()

    this.localFeeds.set(name, core)
    this._replicateCoreOnExistingSockets(core)

    const discovery = this.swarm.join(core.discoveryKey, { server: true, client: true })
    await discovery.flushed()
    return core
  }

  async openRemoteReplica(feedKeyHex, localAlias, { valueEncoding = 'json' } = {}) {
    if (!this.started || !this.swarm) {
      throw new MeshNodeError('NODE_NOT_STARTED', `OperatorMeshNode ${this.nodeId} must be started first`)
    }
    if (typeof feedKeyHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(feedKeyHex)) {
      throw new MeshNodeError('INVALID_FEED_KEY', 'feedKeyHex must be a 64-character hex string')
    }
    if (typeof localAlias !== 'string' || !localAlias.trim()) {
      throw new MeshNodeError('INVALID_ARGUMENT', 'localAlias must be a non-empty string')
    }

    const normalizedKey = feedKeyHex.toLowerCase()
    if (this.remoteReplicas.has(localAlias)) {
      const existing = this.remoteReplicas.get(localAlias)
      if (existing.key.toString('hex') !== normalizedKey) {
        throw new MeshNodeError('ALIAS_CONFLICT', `Replica alias ${localAlias} already bound to a different feed key`)
      }
      return existing
    }

    const replicaDir = join(this.storageDir, 'replicas', localAlias)
    await mkdir(replicaDir, { recursive: true, mode: 0o700 })

    const core = new Hypercore(
      Hypercore.defaultStorage(replicaDir, { allowBackup: true }),
      Buffer.from(normalizedKey, 'hex'),
      { valueEncoding }
    )
    await core.ready()

    this.remoteReplicas.set(localAlias, core)
    this._replicateCoreOnExistingSockets(core)

    this.swarm.join(core.discoveryKey, { server: true, client: true })
    await this.swarm.flush()
    return core
  }

  async waitForFeedLength(core, minLength, timeoutMs = 8000) {
    if (!core || core.closed) {
      throw new MeshNodeError('INVALID_CORE', 'Cannot wait on null or closed Hypercore')
    }
    if (!Number.isInteger(minLength) || minLength < 0) {
      throw new MeshNodeError('INVALID_ARGUMENT', 'minLength must be a non-negative integer')
    }
    if (minLength === 0) return []

    const deadline = Date.now() + timeoutMs
    await core.update({ wait: false }).catch(() => {})

    const blocks = []
    for (let i = 0; i < minLength; i++) {
      const remaining = Math.max(100, deadline - Date.now())
      const block = await core.get(i, { wait: true, timeout: remaining })
      if (block === null || block === undefined) {
        throw new MeshNodeError('BLOCK_UNAVAILABLE', `Block ${i} unavailable within ${timeoutMs}ms`)
      }
      blocks.push(block)
    }
    return blocks
  }

  async registerBlindMirror(feedKeyHex) {
    if (!this.started || !this.swarm) {
      throw new MeshNodeError('NODE_NOT_STARTED', `OperatorMeshNode ${this.nodeId} must be started first`)
    }
    return this.blindMirrorStore.registerBlindMirror(feedKeyHex)
  }

  async inspectBlindMirrorDisk(feedKeyHex, searchSubstring) {
    return this.blindMirrorStore.inspectBlindMirrorDisk(feedKeyHex, searchSubstring)
  }

  async rotateBootstrap(newBootstrapList) {
    if (!this.started) {
      throw new MeshNodeError('NODE_NOT_STARTED', `OperatorMeshNode ${this.nodeId} must be started first`)
    }
    const parsedNewBootstrap = parseBootstrapList(newBootstrapList)
    this.bootstrap = parsedNewBootstrap
    await this._persistBootstrapConfig()

    for (const socket of this.activeSockets) {
      socket.destroy()
    }
    this.activeSockets.clear()

    if (this.swarm) {
      await this.swarm.destroy()
      this.swarm = null
    }

    this.replicatedSocketsByCore = new WeakMap()
    this.swarm = await this._createSwarm()
    this._attachSwarmListeners(this.swarm)

    const cores = this._allManagedCores()
    const flushedPromises = cores.map((core) => {
      const discovery = this.swarm.join(core.discoveryKey, { server: true, client: true })
      return discovery.flushed()
    })
    await Promise.all(flushedPromises)
    await this.swarm.flush()

    return {
      nodeId: this.nodeId,
      bootstrap: this.bootstrap,
      rejoinedFeeds: cores.length
    }
  }

  async close() {
    if (this.closed) return
    this.closed = true

    for (const socket of this.activeSockets) {
      socket.destroy()
    }
    this.activeSockets.clear()

    if (this.swarm) {
      const swarm = this.swarm
      this.swarm = null
      await swarm.destroy()
    }

    const cores = this._allManagedCores()
    this.localFeeds.clear()
    this.remoteReplicas.clear()
    this.blindMirrorStore.mirrors.clear()

    await Promise.allSettled(cores.map((core) => core.close()))
  }
}

module.exports = {
  MeshNodeError,
  BlindMirrorStore,
  OperatorMeshNode
}
