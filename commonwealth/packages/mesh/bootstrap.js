'use strict'

const dgram = require('node:dgram')
const net = require('node:net')
const HyperDHT = require('hyperdht')

const UDX_TARGET_SOCKET_BUFFER_BYTES = 1048576

/**
 * Raise bound UDX UDP socket receive and transmit buffers to at least 1 MiB
 * (2 MiB effective allocation on Linux when rmem_max/wmem_max >= 2 MiB) so
 * libudx's hardcoded 212 KB SO_SNDBUF does not drop bursts during git bundle syncs.
 */
function tuneDhtSocketBuffers(dht, targetBytes = UDX_TARGET_SOCKET_BUFFER_BYTES) {
  const io = dht && dht.io
  if (!io) return
  for (const key of ['serverSocket', 'clientSocket']) {
    const sock = io[key]
    if (!sock || !sock.bound) continue
    try {
      if (typeof sock.getRecvBufferSize === 'function' && sock.getRecvBufferSize() < targetBytes) {
        sock.setRecvBufferSize(targetBytes)
      }
      if (typeof sock.getSendBufferSize === 'function' && sock.getSendBufferSize() < targetBytes) {
        sock.setSendBufferSize(targetBytes)
      }
    } catch {
      // Best-effort when host kernel rmem_max / wmem_max is capped lower
    }
  }
}

/**
 * Reserve an ephemeral UDP port on a specific numeric IPv4 interface so
 * HyperDHT.bootstrapper (which requires a non-zero port) can bind cleanly
 * when callers request port 0.
 */
function allocateFreeUdpPort(host) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    socket.once('error', reject)
    socket.bind(0, host, () => {
      const address = socket.address()
      socket.close((closeErr) => {
        if (closeErr) reject(closeErr)
        else resolve(address.port)
      })
    })
  })
}

class BootstrapNode {
  constructor({ host = '127.0.0.1', port = 0 } = {}) {
    if (!net.isIPv4(host) || host === '0.0.0.0') {
      throw new Error(`BootstrapNode requires a concrete numeric IPv4 host, got: ${host}`)
    }
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`BootstrapNode requires an integer port 0..65535, got: ${port}`)
    }
    this.host = host
    this.port = port
    this.dht = null
    this.boundHost = null
    this.boundPort = null
    this.endpoint = null
    this.bootstrapEntry = null
  }

  async start() {
    if (this.dht) {
      return {
        host: this.boundHost,
        port: this.boundPort,
        endpoint: this.endpoint,
        bootstrapEntry: this.bootstrapEntry
      }
    }

    const bindPort = this.port === 0 ? await allocateFreeUdpPort(this.host) : this.port
    const dht = HyperDHT.bootstrapper(bindPort, this.host, { host: this.host })
    this.dht = dht

    try {
      await dht.ready()
      tuneDhtSocketBuffers(dht)
    } catch (err) {
      await dht.destroy().catch(() => {})
      this.dht = null
      throw err
    }

    const addr = dht.address() || { host: this.host, port: bindPort }
    this.boundHost = addr.host || this.host
    this.boundPort = addr.port || bindPort
    this.endpoint = `${this.boundHost}:${this.boundPort}`
    this.bootstrapEntry = { host: this.boundHost, port: this.boundPort }

    return {
      host: this.boundHost,
      port: this.boundPort,
      endpoint: this.endpoint,
      bootstrapEntry: this.bootstrapEntry
    }
  }

  async close() {
    if (!this.dht) return
    const dht = this.dht
    this.dht = null
    await dht.destroy()
  }
}

module.exports = {
  BootstrapNode,
  UDX_TARGET_SOCKET_BUFFER_BYTES,
  tuneDhtSocketBuffers
}
