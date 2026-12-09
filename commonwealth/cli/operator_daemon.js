#!/usr/bin/env node
'use strict'

const fsSync = require('node:fs')
const fs = require('node:fs/promises')
const net = require('node:net')
const path = require('node:path')
const { parseArgs } = require('node:util')

const {
  BootstrapNode,
  OperatorMeshNode,
  generateOperatorSigningKeypair,
  createContactBundle,
  verifyContactBundle,
  parseNumericEndpoint
} = require('../packages/mesh')

const USAGE_TEXT = `Digital Commonwealth raw-UDP operator daemon

Usage:
  operator_daemon.js [options]

Options:
  --operator-id <id>       Operator identifier (env: CW_OPERATOR_ID, default: operator-node)
  --commonwealth-id <id>   Commonwealth identifier (env: CW_COMMONWEALTH_ID, default: digital-commonwealth)
  --data-dir <dir>         Persistent state directory (env: CW_DATA_DIR, default: /data or ./.cw-operator-data)
  --bind-host <ipv4>       Concrete numeric IPv4 interface to bind (env: CW_BIND_HOST, default: 127.0.0.1)
  --advertise-host <ipv4>  Public numeric IPv4 to advertise (env: CW_ADVERTISE_HOST, default: --bind-host)
  --udp-port <port>        UDP port 0..65535 (env: CW_UDP_PORT, default: 49737)
  --swarm-port <port>      Fixed Hyperswarm UDP port 0..65535 (env: CW_SWARM_PORT, default: 0)
  --peers <list>           Comma-separated numeric ip:port peer bootstraps (env: CW_PEER_BOOTSTRAPS)
  --outbound-only          Outbound-only CGNAT replica mode: skips local HyperDHT bootstrap server and dials --peers outbound (env: CW_OUTBOUND_ONLY)
  --charter-pub <hex>      64-char hex Ed25519 charter verifying key (env: CW_CHARTER_PUB_HEX)
  --mirror-feeds <list>    Comma-separated 64-char hex Hypercore feed keys (env: CW_MIRROR_FEEDS)
  -h, --help               Show this help text and exit
`

function nonEmptyString(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function dedupePreserveOrder(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item)
      out.push(item)
    }
  }
  return out
}

function resolveDefaultDataDir() {
  return fsSync.existsSync('/data') ? '/data' : path.resolve('./.cw-operator-data')
}

function validateConcreteIpv4(host, label) {
  if (!net.isIPv4(host) || host === '0.0.0.0') {
    throw new Error(`${label} requires a concrete numeric IPv4 address (not 0.0.0.0 or DNS), got: ${host}`)
  }
  return host
}

function parseUdpPort(rawPort, label = 'udp-port') {
  if (typeof rawPort === 'number') {
    if (!Number.isInteger(rawPort) || rawPort < 0 || rawPort > 65535) {
      throw new Error(`${label} must be an integer 0..65535, got: ${rawPort}`)
    }
    return rawPort
  }
  const text = String(rawPort).trim()
  if (!/^\d+$/.test(text)) {
    throw new Error(`${label} must be an integer 0..65535, got: ${rawPort}`)
  }
  const port = Number(text)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`${label} must be an integer 0..65535, got: ${rawPort}`)
  }
  return port
}

function parsePeerBootstraps(rawPeers) {
  if (Array.isArray(rawPeers)) {
    return dedupePreserveOrder(rawPeers.map((ep) => parseNumericEndpoint(ep).formatted))
  }
  const text = nonEmptyString(rawPeers)
  if (!text) return []
  const items = text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  return dedupePreserveOrder(items.map((ep) => parseNumericEndpoint(ep).formatted))
}

function parseMirrorFeeds(rawFeeds) {
  const list = Array.isArray(rawFeeds)
    ? rawFeeds.map((k) => String(k).trim()).filter(Boolean)
    : (nonEmptyString(rawFeeds) || '')
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)

  const normalized = list.map((feedKey) => {
    if (!/^[0-9a-fA-F]{64}$/.test(feedKey)) {
      throw new Error(`mirror-feeds entries must be 64-character hex keys, got: ${feedKey}`)
    }
    return feedKey.toLowerCase()
  })
  return dedupePreserveOrder(normalized)
}

function parseEnvBoolean(value) {
  const normalized = nonEmptyString(value)
  if (!normalized) return false
  const lower = normalized.toLowerCase()
  return lower === '1' || lower === 'true'
}

function parseDaemonArgs(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({
    args: argv,
    options: {
      'operator-id': { type: 'string' },
      'commonwealth-id': { type: 'string' },
      'data-dir': { type: 'string' },
      'bind-host': { type: 'string' },
      'advertise-host': { type: 'string' },
      'udp-port': { type: 'string' },
      'swarm-port': { type: 'string' },
      peers: { type: 'string' },
      'outbound-only': { type: 'boolean' },
      'charter-pub': { type: 'string' },
      'mirror-feeds': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    allowPositionals: false
  })

  if (values.help) {
    return { help: true }
  }

  const operatorId = nonEmptyString(values['operator-id']) || nonEmptyString(env.CW_OPERATOR_ID) || 'operator-node'
  const commonwealthId =
    nonEmptyString(values['commonwealth-id']) || nonEmptyString(env.CW_COMMONWEALTH_ID) || 'digital-commonwealth'
  const dataDir = path.resolve(
    nonEmptyString(values['data-dir']) || nonEmptyString(env.CW_DATA_DIR) || resolveDefaultDataDir()
  )
  const bindHost = validateConcreteIpv4(
    nonEmptyString(values['bind-host']) || nonEmptyString(env.CW_BIND_HOST) || '127.0.0.1',
    'bind-host'
  )
  const advertiseHost = validateConcreteIpv4(
    nonEmptyString(values['advertise-host']) || nonEmptyString(env.CW_ADVERTISE_HOST) || bindHost,
    'advertise-host'
  )
  const udpPort = parseUdpPort(nonEmptyString(values['udp-port']) || nonEmptyString(env.CW_UDP_PORT) || '49737', 'udp-port')
  const swarmPort = parseUdpPort(
    nonEmptyString(values['swarm-port']) || nonEmptyString(env.CW_SWARM_PORT) || '0',
    'swarm-port'
  )
  const peerEndpoints = parsePeerBootstraps(
    values.peers !== undefined ? values.peers : env.CW_PEER_BOOTSTRAPS || ''
  )
  const outboundOnly =
    values['outbound-only'] !== undefined ? Boolean(values['outbound-only']) : parseEnvBoolean(env.CW_OUTBOUND_ONLY)
  const charterPubHexRaw = nonEmptyString(values['charter-pub']) || nonEmptyString(env.CW_CHARTER_PUB_HEX)
  if (charterPubHexRaw && !/^[0-9a-fA-F]{64}$/.test(charterPubHexRaw)) {
    throw new Error('charter-pub must be a 64-character hex Ed25519 verifying key')
  }
  const mirrorFeeds = parseMirrorFeeds(
    values['mirror-feeds'] !== undefined ? values['mirror-feeds'] : env.CW_MIRROR_FEEDS || ''
  )

  return {
    help: false,
    operatorId,
    commonwealthId,
    dataDir,
    bindHost,
    advertiseHost,
    udpPort,
    swarmPort,
    peerEndpoints,
    outboundOnly,
    charterPubHex: charterPubHexRaw ? charterPubHexRaw.toLowerCase() : null,
    mirrorFeeds
  }
}

async function ensurePrivateDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true, mode: 0o700 })
  await fs.chmod(dirPath, 0o700)
}

async function loadOrCreateIdentity(identityPath, operatorId) {
  try {
    const raw = await fs.readFile(identityPath, 'utf8')
    const parsed = JSON.parse(raw)
    if (
      !parsed ||
      typeof parsed.publicKeyHex !== 'string' ||
      typeof parsed.privateKeyDerHex !== 'string' ||
      !/^[0-9a-fA-F]{64}$/.test(parsed.publicKeyHex)
    ) {
      throw new Error(`Invalid operator identity file at ${identityPath}`)
    }
    await fs.chmod(identityPath, 0o600)
    return parsed
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      throw err
    }
  }

  const keypair = generateOperatorSigningKeypair()
  const identity = {
    operatorId,
    publicKeyHex: keypair.publicKeyHex,
    privateKeyDerHex: keypair.privateKeyDerHex,
    createdAt: new Date().toISOString()
  }
  await fs.writeFile(identityPath, `${JSON.stringify(identity, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await fs.chmod(identityPath, 0o600)
  return identity
}

async function startOperatorDaemon(opts = {}) {
  const operatorId = nonEmptyString(opts.operatorId) || 'operator-node'
  const commonwealthId = nonEmptyString(opts.commonwealthId) || 'digital-commonwealth'
  const dataDir = path.resolve(nonEmptyString(opts.dataDir) || resolveDefaultDataDir())
  const outboundOnly = Boolean(opts.outboundOnly)
  const bindHost = validateConcreteIpv4(nonEmptyString(opts.bindHost) || '127.0.0.1', 'bindHost')
  const advertiseHost = validateConcreteIpv4(nonEmptyString(opts.advertiseHost) || bindHost, 'advertiseHost')
  const udpPort = parseUdpPort(opts.udpPort !== undefined ? opts.udpPort : 49737, 'udp-port')
  const swarmPort = parseUdpPort(opts.swarmPort !== undefined ? opts.swarmPort : 0, 'swarm-port')
  if (!outboundOnly && swarmPort > 0 && udpPort > 0 && swarmPort === udpPort) {
    throw new Error('swarm-port must differ from udp-port')
  }
  const peerEndpoints = parsePeerBootstraps(opts.peerEndpoints || [])
  if (outboundOnly && peerEndpoints.length === 0) {
    throw new Error('outbound-only mode requires at least one numeric ip:port in --peers / CW_PEER_BOOTSTRAPS')
  }
  const mirrorFeeds = parseMirrorFeeds(opts.mirrorFeeds || [])
  const explicitCharterPub = nonEmptyString(opts.charterPubHex)
  if (explicitCharterPub && !/^[0-9a-fA-F]{64}$/.test(explicitCharterPub)) {
    throw new Error('charterPubHex must be a 64-character hex Ed25519 verifying key')
  }

  const meshDir = path.join(dataDir, 'mesh')
  await ensurePrivateDir(dataDir)
  await ensurePrivateDir(meshDir)

  const identityPath = path.join(dataDir, 'operator-identity.json')
  const identity = await loadOrCreateIdentity(identityPath, operatorId)

  let bootstrapNode = null
  let meshNode = null

  try {
    let bindEndpoint = null
    let advertisedEndpoint = null
    let swarmEndpoint = null
    let meshBootstrap
    let bundleEndpoints

    if (outboundOnly) {
      meshBootstrap = peerEndpoints
      bundleEndpoints = peerEndpoints
    } else {
      bootstrapNode = new BootstrapNode({ host: bindHost, port: udpPort })
      const bsInfo = await bootstrapNode.start()
      const boundPort = bsInfo.port
      bindEndpoint = `${bindHost}:${boundPort}`
      advertisedEndpoint = `${advertiseHost}:${boundPort}`
      meshBootstrap = dedupePreserveOrder([bindEndpoint, ...peerEndpoints])
      bundleEndpoints = dedupePreserveOrder([advertisedEndpoint, ...peerEndpoints])
    }

    if (!outboundOnly && swarmPort > 0) {
      meshNode = new OperatorMeshNode({
        nodeId: operatorId,
        storageDir: meshDir,
        bootstrap: meshBootstrap,
        swarmPort,
        swarmHost: bindHost,
        firewalled: false
      })
      swarmEndpoint = `${bindHost}:${swarmPort}`
    } else {
      meshNode = new OperatorMeshNode({
        nodeId: operatorId,
        storageDir: meshDir,
        bootstrap: meshBootstrap
      })
    }
    await meshNode.start()

    const heartbeatCore = await meshNode.openLocalFeed('operator-heartbeat')
    await heartbeatCore.append({
      type: 'operator_heartbeat',
      operatorId,
      commonwealthId,
      outboundOnly,
      advertisedEndpoint,
      operatorPubHex: identity.publicKeyHex,
      startedAt: new Date().toISOString()
    })

    for (const feedKey of mirrorFeeds) {
      await meshNode.blindMirrorStore.registerBlindMirror(feedKey)
    }

    const charterPubHex = explicitCharterPub ? explicitCharterPub.toLowerCase() : identity.publicKeyHex
    const contactBundle = createContactBundle({
      commonwealthId,
      charterPubHex,
      bootstrapEndpoints: bundleEndpoints,
      signerPrivDerHex: identity.privateKeyDerHex,
      signerPubHex: identity.publicKeyHex
    })
    verifyContactBundle(contactBundle, identity.publicKeyHex)

    const contactBundlePath = path.join(dataDir, 'contact-bundle.json')
    await fs.writeFile(contactBundlePath, `${JSON.stringify(contactBundle, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o644
    })
    await fs.chmod(contactBundlePath, 0o644)

    let stopPromise = null
    const stop = async () => {
      if (!stopPromise) {
        stopPromise = (async () => {
          await meshNode.close().catch(() => {})
          if (bootstrapNode) {
            await bootstrapNode.close().catch(() => {})
          }
        })()
      }
      return stopPromise
    }

    return {
      operatorId,
      commonwealthId,
      dataDir,
      outboundOnly,
      bindEndpoint,
      advertisedEndpoint,
      swarmEndpoint,
      operatorPubHex: identity.publicKeyHex,
      heartbeatFeedKeyHex: heartbeatCore.key.toString('hex'),
      contactBundlePath,
      contactBundle,
      meshNode,
      bootstrapNode,
      stop
    }
  } catch (err) {
    if (meshNode) {
      await meshNode.close().catch(() => {})
    }
    if (bootstrapNode) {
      await bootstrapNode.close().catch(() => {})
    }
    throw err
  }
}

async function main() {
  const parsed = parseDaemonArgs(process.argv.slice(2), process.env)
  if (parsed.help) {
    process.stdout.write(USAGE_TEXT)
    process.exit(0)
  }

  const daemon = await startOperatorDaemon(parsed)
  let shuttingDown = false

  const handleSignal = async () => {
    if (shuttingDown) return
    shuttingDown = true
    await daemon.stop()
    process.exit(0)
  }

  process.on('SIGINT', handleSignal)
  process.on('SIGTERM', handleSignal)

  process.stdout.write(
    `${JSON.stringify({
      event: 'operator_ready',
      operatorId: daemon.operatorId,
      outboundOnly: daemon.outboundOnly,
      bindEndpoint: daemon.bindEndpoint,
      advertisedEndpoint: daemon.advertisedEndpoint,
      swarmEndpoint: daemon.swarmEndpoint,
      operatorPubHex: daemon.operatorPubHex,
      heartbeatFeedKeyHex: daemon.heartbeatFeedKeyHex,
      contactBundlePath: daemon.contactBundlePath
    })}\n`
  )
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`${err && err.stack ? err.stack : String(err)}\n`)
    process.exit(1)
  })
}

module.exports = {
  parseDaemonArgs,
  startOperatorDaemon
}
