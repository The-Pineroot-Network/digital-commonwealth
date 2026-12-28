'use strict';

const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { URL } = require('node:url');
const { promisify } = require('node:util');

const HyperDHT = require('hyperdht');

const {
  delegateDeviceSubkey,
  generateEd25519Keypair,
  generateX25519Keypair,
  revokeDeviceSubkey,
  signDomain,
  verifyDomain,
  x25519KeypairFromPrivateKey
} = require('../../packages/charter');
const { parseNumericEndpoint } = require('../../packages/mesh');
const { BridgePolicyError, BridgeVerificationError } = require('../errors');

const execFileAsync = promisify(execFile);

const VPN_EXIT_SCOPE = 'vpn:exit';
const VPN_ENROLL_DOMAIN = 'cw:vpn-enroll:v1';
const VPN_LIST_DOMAIN = 'cw:vpn-list:v1';
const VPN_REVOKE_DOMAIN = 'cw:vpn-revoke:v1';
const VPN_GATEWAY_ANNOUNCE_DOMAIN = 'cw:vpn-gateway-announce:v1';
const DEFAULT_VPN_SUBNET_CIDR = '10.66.0.0/24';
const DEFAULT_VPN_MAX_DEVICES = 5;
const DEFAULT_VPN_DEVICE_TTL_DAYS = 90;

const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const WG_BASE64_RE = /^[A-Za-z0-9+/]{43}=$/;
const IFACE_NAME_RE = /^[a-zA-Z0-9_.-]{1,15}$/;
const CONTROL_CHAR_RE = /[\r\n\0-\x1f\x7f]/;

/**
 * Convert a 32-byte X25519 hex string to a 44-character WireGuard base64 key.
 */
function hexX25519ToWireGuardBase64(hex) {
  if (typeof hex !== 'string' || !HEX_64_RE.test(hex.trim())) {
    throw new TypeError('hex must be a 64-character hex string');
  }
  return Buffer.from(hex.trim(), 'hex').toString('base64');
}

/**
 * Strictly validate a 44-character WireGuard base64 key and convert to 64-char lowercase hex.
 */
function wireGuardBase64ToHexX25519(b64) {
  if (typeof b64 !== 'string' || !WG_BASE64_RE.test(b64)) {
    throw new TypeError('WireGuard key must be a canonical 44-character base64 string');
  }
  const buf = Buffer.from(b64, 'base64');
  if (buf.length !== 32 || buf.toString('base64') !== b64) {
    throw new TypeError('WireGuard key failed canonical 32-byte base64 validation');
  }
  return buf.toString('hex');
}

/**
 * Derive a WireGuard base64 public key from a WireGuard base64 private key.
 */
function deriveWireGuardPublicKeyBase64(privateKeyBase64) {
  const privHex = wireGuardBase64ToHexX25519(privateKeyBase64);
  const kp = x25519KeypairFromPrivateKey(privHex);
  return hexX25519ToWireGuardBase64(kp.publicKeyHex);
}

function assertCleanIniValue(value, label) {
  const text = String(value ?? '').trim();
  if (!text || CONTROL_CHAR_RE.test(text)) {
    throw new BridgePolicyError(`Invalid ${label} for WireGuard config`, 'INVALID_WG_CONFIG');
  }
  return text;
}

/**
 * Render a standard WireGuard client INI configuration file.
 */
function renderWireGuardClientConfig({
  privateKeyBase64,
  addressCidr,
  ipv6AddressCidr = null,
  dns = [],
  gatewayPublicKeyBase64,
  endpoint,
  allowedIps = '0.0.0.0/0, ::/0',
  persistentKeepalive = 25
}) {
  wireGuardBase64ToHexX25519(privateKeyBase64);
  wireGuardBase64ToHexX25519(gatewayPublicKeyBase64);

  const cleanAddress = assertCleanIniValue(addressCidr, 'addressCidr');
  const cleanEndpoint = assertCleanIniValue(endpoint, 'endpoint');
  const cleanAllowedIps = Array.isArray(allowedIps)
    ? assertCleanIniValue(allowedIps.join(', '), 'allowedIps')
    : assertCleanIniValue(allowedIps, 'allowedIps');

  const addresses = [cleanAddress];
  if (ipv6AddressCidr !== null && ipv6AddressCidr !== undefined && String(ipv6AddressCidr).trim()) {
    addresses.push(assertCleanIniValue(ipv6AddressCidr, 'ipv6AddressCidr'));
  }

  const dnsList = Array.isArray(dns)
    ? dns.map((d) => String(d).trim()).filter(Boolean)
    : typeof dns === 'string' && dns.trim()
      ? dns.split(',').map((d) => d.trim()).filter(Boolean)
      : [];
  for (const d of dnsList) {
    assertCleanIniValue(d, 'dns');
  }

  const interfaceLines = [
    '[Interface]',
    `PrivateKey = ${privateKeyBase64}`,
    `Address = ${addresses.join(', ')}`
  ];
  if (dnsList.length > 0) {
    interfaceLines.push(`DNS = ${dnsList.join(', ')}`);
  }

  const peerLines = [
    '[Peer]',
    `PublicKey = ${gatewayPublicKeyBase64}`,
    `Endpoint = ${cleanEndpoint}`,
    `AllowedIPs = ${cleanAllowedIps}`
  ];
  if (
    persistentKeepalive !== null &&
    persistentKeepalive !== undefined &&
    persistentKeepalive !== false &&
    Number(persistentKeepalive) > 0
  ) {
    if (!Number.isInteger(Number(persistentKeepalive)) || Number(persistentKeepalive) > 65535) {
      throw new RangeError('persistentKeepalive must be an integer 1..65535');
    }
    peerLines.push(`PersistentKeepalive = ${Number(persistentKeepalive)}`);
  }

  return `${interfaceLines.join('\n')}\n\n${peerLines.join('\n')}\n`;
}

function validateHex64(value, label) {
  if (typeof value !== 'string' || !HEX_64_RE.test(value.trim())) {
    throw new TypeError(`${label} must be a 64-character hex string`);
  }
  return value.trim().toLowerCase();
}

/**
 * Create a signed VPN device enrollment request with a bounded `vpn:exit` delegation certificate.
 */
function createSignedVpnEnrollRequest({
  identity,
  gatewayEd25519Pub,
  deviceId,
  ttlSeconds = DEFAULT_VPN_DEVICE_TTL_DAYS * 86400,
  now = Math.floor(Date.now() / 1000)
}) {
  if (!identity || !identity.id || !identity.ed25519SeedHex) {
    throw new TypeError('Valid member identity with ed25519SeedHex is required');
  }
  const cleanGatewayPub = validateHex64(gatewayEd25519Pub, 'gatewayEd25519Pub');
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
    throw new RangeError('ttlSeconds must be a positive integer');
  }

  const expiresAt = now + ttlSeconds;
  const delegated = delegateDeviceSubkey(identity, {
    deviceId,
    scopes: [VPN_EXIT_SCOPE],
    expiresAt,
    now
  });

  const wgPrivateKeyBase64 = hexX25519ToWireGuardBase64(delegated.deviceX25519Priv);
  const wgPublicKeyBase64 = hexX25519ToWireGuardBase64(delegated.deviceX25519Pub);

  const body = {
    action: 'enroll',
    gatewayEd25519Pub: cleanGatewayPub,
    memberId: identity.id,
    deviceId: delegated.deviceId,
    delegationCert: delegated.delegationCert,
    requestedAt: now,
    nonce: crypto.randomBytes(16).toString('hex')
  };
  const signature = signDomain(VPN_ENROLL_DOMAIN, body, identity.ed25519SeedHex);

  return {
    request: {
      ...body,
      signature
    },
    device: {
      deviceId: delegated.deviceId,
      memberId: identity.id,
      deviceX25519Priv: delegated.deviceX25519Priv,
      deviceX25519Pub: delegated.deviceX25519Pub,
      wgPrivateKeyBase64,
      wgPublicKeyBase64,
      delegationCert: delegated.delegationCert,
      issuedAt: now,
      expiresAt
    }
  };
}

/**
 * Create a signed VPN device list request.
 */
function createSignedVpnListRequest({
  identity,
  gatewayEd25519Pub,
  now = Math.floor(Date.now() / 1000)
}) {
  if (!identity || !identity.id || !identity.ed25519SeedHex) {
    throw new TypeError('Valid member identity with ed25519SeedHex is required');
  }
  const cleanGatewayPub = validateHex64(gatewayEd25519Pub, 'gatewayEd25519Pub');
  const body = {
    action: 'list',
    gatewayEd25519Pub: cleanGatewayPub,
    memberId: identity.id,
    requestedAt: now,
    nonce: crypto.randomBytes(16).toString('hex')
  };
  const signature = signDomain(VPN_LIST_DOMAIN, body, identity.ed25519SeedHex);
  return { ...body, signature };
}

/**
 * Create a signed VPN device revocation request with a master revocation certificate.
 */
function createSignedVpnRevokeRequest({
  identity,
  gatewayEd25519Pub,
  deviceId,
  reason = 'revoked',
  now = Math.floor(Date.now() / 1000)
}) {
  if (!identity || !identity.id || !identity.ed25519SeedHex) {
    throw new TypeError('Valid member identity with ed25519SeedHex is required');
  }
  const cleanGatewayPub = validateHex64(gatewayEd25519Pub, 'gatewayEd25519Pub');
  const revocationCert = revokeDeviceSubkey(identity, { deviceId, reason, now });
  const body = {
    action: 'revoke',
    gatewayEd25519Pub: cleanGatewayPub,
    memberId: identity.id,
    deviceId: revocationCert.deviceId,
    revocationCert,
    requestedAt: now,
    nonce: crypto.randomBytes(16).toString('hex')
  };
  const signature = signDomain(VPN_REVOKE_DOMAIN, body, identity.ed25519SeedHex);
  return { ...body, signature };
}

/**
 * Verify a signed VPN gateway announcement record.
 */
function verifyVpnGatewayAnnouncement(announcement) {
  if (!announcement || typeof announcement !== 'object') {
    return false;
  }
  if (typeof announcement.gatewayEd25519Pub !== 'string' || !HEX_64_RE.test(announcement.gatewayEd25519Pub)) {
    return false;
  }
  if (typeof announcement.signature !== 'string') {
    return false;
  }
  const { signature, ...payload } = announcement;
  return verifyDomain(
    VPN_GATEWAY_ANNOUNCE_DOMAIN,
    payload,
    signature,
    announcement.gatewayEd25519Pub
  );
}

function normalizeBootstrapList(bootstrap) {
  const list = Array.isArray(bootstrap) ? bootstrap : [bootstrap];
  if (list.length === 0) {
    throw new TypeError('bootstrap must be a non-empty array of endpoints');
  }
  return list.map((entry) => {
    if (entry && typeof entry === 'object' && typeof entry.host === 'string' && Number.isInteger(entry.port)) {
      return { host: entry.host, port: entry.port };
    }
    const parsed = parseNumericEndpoint(entry);
    return { host: parsed.host, port: parsed.port };
  });
}

/**
 * Send one newline-delimited JSON control request to a gateway over HyperDHT.
 */
async function sendVpnControlRequestOverDht({
  bootstrap,
  gatewayEd25519Pub,
  request,
  timeoutMs = 8000
}) {
  const normalizedBootstrap = normalizeBootstrapList(bootstrap);
  const cleanPub = validateHex64(gatewayEd25519Pub, 'gatewayEd25519Pub');
  const maxBytes = 256 * 1024;
  const dht = new HyperDHT({ bootstrap: normalizedBootstrap });
  let socket = null;

  try {
    await dht.ready();
    socket = dht.connect(Buffer.from(cleanPub, 'hex'));

    const responseObj = await new Promise((resolve, reject) => {
      let settled = false;
      const chunks = [];
      let totalBytes = 0;

      const finish = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(val);
      };

      const timer = setTimeout(() => {
        if (socket && !socket.destroyed) {
          socket.destroy();
        }
        finish(new Error(`DHT VPN control request timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      socket.on('error', (err) => {
        finish(err);
      });

      socket.on('data', (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          socket.destroy();
          finish(new Error('DHT VPN control response exceeded 256 KiB limit'));
          return;
        }
        chunks.push(buf);
        const joined = Buffer.concat(chunks);
        const nlIdx = joined.indexOf(0x0a);
        if (nlIdx >= 0) {
          const line = joined.subarray(0, nlIdx).toString('utf8').trim();
          try {
            finish(null, JSON.parse(line));
          } catch (err) {
            finish(new Error(`Invalid JSON response from DHT VPN control server: ${err.message}`));
          }
        }
      });

      socket.on('end', () => {
        if (settled) return;
        const line = Buffer.concat(chunks).toString('utf8').trim();
        if (!line) {
          finish(new Error('Empty response from DHT VPN control server'));
          return;
        }
        try {
          finish(null, JSON.parse(line));
        } catch (err) {
          finish(new Error(`Invalid JSON response from DHT VPN control server: ${err.message}`));
        }
      });

      socket.on('close', () => {
        if (!settled) {
          finish(new Error('DHT VPN control socket closed before response'));
        }
      });

      socket.write(`${JSON.stringify(request)}\n`);
    });

    return responseObj;
  } finally {
    if (socket && !socket.destroyed) {
      socket.destroy();
    }
    await dht.destroy().catch(() => {});
  }
}

/**
 * Send one control request to a gateway HTTP control server.
 */
async function sendVpnControlRequestOverHttp({
  controlUrl,
  action,
  request,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000
}) {
  if (typeof fetchImpl !== 'function') {
    throw new BridgePolicyError('fetch implementation is required', 'MISSING_FETCH_IMPL');
  }
  const baseUrl = String(controlUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    throw new TypeError('controlUrl is required');
  }
  if (!['info', 'enroll', 'list', 'revoke'].includes(action)) {
    throw new TypeError(`Unsupported VPN control action: ${action}`);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = action === 'info' ? `${baseUrl}/v1/info` : `${baseUrl}/v1/${action}`;
    const opts =
      action === 'info'
        ? { method: 'GET', headers: { Accept: 'application/json' }, signal: controller.signal }
        : {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json'
            },
            body: JSON.stringify(request),
            signal: controller.signal
          };

    const resp = await fetchImpl(url, opts);
    const json = await resp.json();
    if (!resp.ok) {
      const code = (json && json.error) || `HTTP_${resp.status}`;
      const err = new BridgeVerificationError(
        (json && json.message) || `VPN control HTTP ${resp.status}: ${code}`,
        code,
        { status: resp.status, body: json }
      );
      err.status = resp.status;
      throw err;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * WireGuard CLI backend invoking `wg` via execFile with explicit argv (zero shell).
 */
class WgCliBackend {
  constructor({ interfaceName = 'wg0', wgBin = 'wg' } = {}) {
    if (typeof interfaceName !== 'string' || !IFACE_NAME_RE.test(interfaceName)) {
      throw new BridgePolicyError('Invalid WireGuard interface name', 'INVALID_WG_INTERFACE');
    }
    if (typeof wgBin !== 'string' || !wgBin.trim() || CONTROL_CHAR_RE.test(wgBin)) {
      throw new BridgePolicyError('Invalid wg binary path', 'INVALID_WG_BIN');
    }
    this.interfaceName = interfaceName;
    this.wgBin = wgBin.trim();
  }

  async getPublicKey() {
    const { stdout } = await execFileAsync(this.wgBin, ['show', this.interfaceName, 'public-key'], {
      shell: false
    });
    const pub = stdout.trim();
    wireGuardBase64ToHexX25519(pub);
    return pub;
  }

  async listPeers() {
    const { stdout } = await execFileAsync(this.wgBin, ['show', this.interfaceName, 'dump'], {
      shell: false
    });
    const peers = new Map();
    const lines = stdout.split(/\r?\n/).filter((l) => l.length > 0);
    // Line 0 is the interface summary (4 tab-separated fields); peers have 8 fields.
    for (let i = 1; i < lines.length; i += 1) {
      const fields = lines[i].split('\t');
      if (fields.length < 4) continue;
      const pubKey = fields[0].trim();
      wireGuardBase64ToHexX25519(pubKey);
      const rawAllowed = fields[3].trim();
      const allowedIps =
        !rawAllowed || rawAllowed === '(none)'
          ? []
          : rawAllowed.split(',').map((s) => s.trim()).filter(Boolean);
      peers.set(pubKey, allowedIps);
    }
    return peers;
  }

  async setPeer(wgPubBase64, allowedIpsList) {
    wireGuardBase64ToHexX25519(wgPubBase64);
    if (!Array.isArray(allowedIpsList) || allowedIpsList.length === 0) {
      throw new BridgePolicyError('allowedIpsList must be a non-empty array', 'INVALID_ALLOWED_IPS');
    }
    const cleanIps = allowedIpsList.map((ip) => assertCleanIniValue(ip, 'allowedIp'));
    await execFileAsync(
      this.wgBin,
      ['set', this.interfaceName, 'peer', wgPubBase64, 'allowed-ips', cleanIps.join(',')],
      { shell: false }
    );
  }

  async removePeer(wgPubBase64) {
    wireGuardBase64ToHexX25519(wgPubBase64);
    await execFileAsync(this.wgBin, ['set', this.interfaceName, 'peer', wgPubBase64, 'remove'], {
      shell: false
    });
  }
}

/**
 * In-memory WireGuard backend for tests and `--mock-wg`.
 */
class InMemoryWgBackend {
  constructor({ publicKeyBase64 = null } = {}) {
    if (publicKeyBase64 !== null && publicKeyBase64 !== undefined) {
      wireGuardBase64ToHexX25519(publicKeyBase64);
      this.publicKeyBase64 = publicKeyBase64;
      this.privateKeyBase64 = null;
    } else {
      const kp = generateX25519Keypair();
      this.privateKeyBase64 = hexX25519ToWireGuardBase64(kp.privateKeyHex);
      this.publicKeyBase64 = hexX25519ToWireGuardBase64(kp.publicKeyHex);
    }
    this.peers = new Map();
  }

  async getPublicKey() {
    return this.publicKeyBase64;
  }

  async listPeers() {
    const copy = new Map();
    for (const [k, ips] of this.peers.entries()) {
      copy.set(k, [...ips]);
    }
    return copy;
  }

  async setPeer(wgPubBase64, allowedIpsList) {
    wireGuardBase64ToHexX25519(wgPubBase64);
    if (!Array.isArray(allowedIpsList) || allowedIpsList.length === 0) {
      throw new BridgePolicyError('allowedIpsList must be a non-empty array', 'INVALID_ALLOWED_IPS');
    }
    this.peers.set(wgPubBase64, allowedIpsList.map((s) => String(s).trim()));
  }

  async removePeer(wgPubBase64) {
    wireGuardBase64ToHexX25519(wgPubBase64);
    this.peers.delete(wgPubBase64);
  }
}

function intToIpv4(num) {
  return [
    (num >>> 24) & 0xff,
    (num >>> 16) & 0xff,
    (num >>> 8) & 0xff,
    num & 0xff
  ].join('.');
}

function ipv4ToInt(ipStr) {
  const parts = ipStr.split('.');
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    acc = ((acc << 8) | n) >>> 0;
  }
  return acc;
}

function parseIpv4SubnetCidr(cidr) {
  if (typeof cidr !== 'string') {
    throw new BridgePolicyError('subnetCidr must be a string', 'INVALID_SUBNET_CIDR');
  }
  const slashIdx = cidr.indexOf('/');
  if (slashIdx < 0) {
    throw new BridgePolicyError(`Invalid IPv4 CIDR: ${cidr}`, 'INVALID_SUBNET_CIDR');
  }
  const ipPart = cidr.slice(0, slashIdx).trim();
  const prefix = Number(cidr.slice(slashIdx + 1).trim());
  if (!net.isIPv4(ipPart) || !Number.isInteger(prefix) || prefix < 8 || prefix > 30) {
    throw new BridgePolicyError(`Invalid IPv4 CIDR (prefix must be 8..30): ${cidr}`, 'INVALID_SUBNET_CIDR');
  }
  const rawInt = ipv4ToInt(ipPart);
  const hostBits = 32 - prefix;
  const mask = (0xffffffff << hostBits) >>> 0;
  const networkInt = (rawInt & mask) >>> 0;
  const totalHosts = 2 ** hostBits;
  const gatewayIpInt = (networkInt + 1) >>> 0;
  return {
    cidr: `${intToIpv4(networkInt)}/${prefix}`,
    prefix,
    networkInt,
    gatewayIpv4: intToIpv4(gatewayIpInt),
    firstOffset: 2,
    lastOffset: totalHosts - 2
  };
}

function expandIpv6ToBigInt(ipStr) {
  if (!net.isIPv6(ipStr)) return null;
  // Reject IPv4-mapped forms for clean prefix arithmetic
  if (ipStr.includes('.')) return null;
  const halves = ipStr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const groups = [...left, ...new Array(missing).fill('0'), ...right];
  if (groups.length !== 8) return null;
  let val = 0n;
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    val = (val << 16n) | BigInt(parseInt(g, 16));
  }
  return val;
}

function bigIntToIpv6(val) {
  const groups = [];
  for (let i = 7; i >= 0; i -= 1) {
    groups.push(((val >> BigInt(i * 16)) & 0xffffn).toString(16));
  }
  // Find longest run of >= 2 '0' groups for RFC 5952 compression
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i += 1) {
    if (groups[i] === '0') {
      if (curStart < 0) curStart = i;
      curLen += 1;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    return groups.join(':');
  }
  const left = groups.slice(0, bestStart).join(':');
  const right = groups.slice(bestStart + bestLen).join(':');
  return `${left}::${right}`;
}

function parseIpv6SubnetCidr(cidr) {
  if (typeof cidr !== 'string') {
    throw new BridgePolicyError('ipv6SubnetCidr must be a string', 'INVALID_IPV6_SUBNET_CIDR');
  }
  const slashIdx = cidr.indexOf('/');
  if (slashIdx < 0) {
    throw new BridgePolicyError(`Invalid IPv6 CIDR: ${cidr}`, 'INVALID_IPV6_SUBNET_CIDR');
  }
  const ipPart = cidr.slice(0, slashIdx).trim();
  const prefix = Number(cidr.slice(slashIdx + 1).trim());
  const rawBig = expandIpv6ToBigInt(ipPart);
  if (rawBig === null || !Number.isInteger(prefix) || prefix < 16 || prefix > 120) {
    throw new BridgePolicyError(`Invalid IPv6 CIDR (prefix must be 16..120): ${cidr}`, 'INVALID_IPV6_SUBNET_CIDR');
  }
  const hostBits = BigInt(128 - prefix);
  const fullMask = (1n << 128n) - 1n;
  const hostMask = (1n << hostBits) - 1n;
  const netMask = fullMask ^ hostMask;
  const networkBigInt = rawBig & netMask;
  return {
    cidr: `${bigIntToIpv6(networkBigInt)}/${prefix}`,
    prefix,
    networkBigInt,
    gatewayIpv6: bigIntToIpv6(networkBigInt + 1n)
  };
}

function arraysEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Charter-governed WireGuard exit gateway controller and DHT/HTTP control plane.
 */
class WireGuardVpnGateway {
  constructor({
    meshNode,
    charterLedger,
    gatewayIdentity = null,
    gatewayId = 'vpn-gateway',
    name = 'exit',
    region = '',
    wgInterface = 'wg0',
    wgEndpoint,
    wgPublicKeyBase64 = null,
    subnetCidr = DEFAULT_VPN_SUBNET_CIDR,
    ipv6SubnetCidr = null,
    dnsAddresses = null,
    maxDevicesPerMember = DEFAULT_VPN_MAX_DEVICES,
    statePath = null,
    wgBackend = null,
    nowFn = () => Math.floor(Date.now() / 1000)
  } = {}) {
    if (!meshNode || typeof meshNode.openLocalFeed !== 'function') {
      throw new BridgePolicyError('meshNode with openLocalFeed() is required', 'INVALID_MESH_NODE');
    }
    if (!charterLedger || typeof charterLedger.snapshot !== 'function') {
      throw new BridgePolicyError('charterLedger with snapshot() is required', 'INVALID_CHARTER_LEDGER');
    }
    if (typeof wgEndpoint !== 'string' || !wgEndpoint.trim() || CONTROL_CHAR_RE.test(wgEndpoint)) {
      throw new BridgePolicyError('wgEndpoint (host:port) is required', 'INVALID_WG_ENDPOINT');
    }
    if (!Number.isInteger(maxDevicesPerMember) || maxDevicesPerMember < 1) {
      throw new BridgePolicyError('maxDevicesPerMember must be a positive integer', 'INVALID_MAX_DEVICES');
    }

    this.meshNode = meshNode;
    this.charterLedger = charterLedger;

    if (gatewayIdentity) {
      this.gatewayIdentity = {
        id: gatewayIdentity.id || String(gatewayId),
        ed25519SeedHex: validateHex64(gatewayIdentity.ed25519SeedHex, 'gatewayIdentity.ed25519SeedHex'),
        ed25519Pub: validateHex64(gatewayIdentity.ed25519Pub, 'gatewayIdentity.ed25519Pub')
      };
    } else {
      const kp = generateEd25519Keypair();
      this.gatewayIdentity = {
        id: String(gatewayId),
        ed25519SeedHex: kp.seedHex,
        ed25519Pub: kp.publicKeyHex
      };
    }

    this.gatewayId = String(gatewayId || 'vpn-gateway');
    this.name = String(name || 'exit');
    this.region = String(region || '');
    this.wgInterface = String(wgInterface || 'wg0');
    this.wgEndpoint = wgEndpoint.trim();

    if (wgPublicKeyBase64 !== null && wgPublicKeyBase64 !== undefined) {
      wireGuardBase64ToHexX25519(wgPublicKeyBase64);
      this.wgPublicKeyBase64 = wgPublicKeyBase64;
    } else {
      this.wgPublicKeyBase64 = null;
    }

    this._ipv4Subnet = parseIpv4SubnetCidr(subnetCidr);
    this.subnetCidr = this._ipv4Subnet.cidr;
    this._ipv6Subnet = ipv6SubnetCidr ? parseIpv6SubnetCidr(ipv6SubnetCidr) : null;
    this.ipv6SubnetCidr = this._ipv6Subnet ? this._ipv6Subnet.cidr : null;

    if (dnsAddresses === null || dnsAddresses === undefined) {
      this.dnsAddresses = [this._ipv4Subnet.gatewayIpv4];
    } else if (Array.isArray(dnsAddresses)) {
      this.dnsAddresses = dnsAddresses.map((d) => assertCleanIniValue(d, 'dnsAddress'));
    } else {
      throw new BridgePolicyError('dnsAddresses must be an array of IP strings', 'INVALID_DNS');
    }

    this.maxDevicesPerMember = maxDevicesPerMember;
    this.statePath = statePath ? path.resolve(statePath) : null;
    this.wgBackend = wgBackend || new WgCliBackend({ interfaceName: this.wgInterface });
    this.nowFn = nowFn;

    this._peers = [];
    this._seenNonces = new Map();
    this._announceCore = null;
    this.gatewayFeedKeyHex = null;
    this._controlDht = null;
    this._ownsControlDht = false;
    this._dhtServer = null;
    this._httpServer = null;
    this._reconcileQueue = Promise.resolve();
    this._tmpWriteCounter = 0;
  }

  getGatewayInfo() {
    return {
      gatewayId: this.gatewayId,
      name: this.name,
      region: this.region,
      gatewayEd25519Pub: this.gatewayIdentity.ed25519Pub,
      gatewayWgPubBase64: this.wgPublicKeyBase64,
      wgEndpoint: this.wgEndpoint,
      subnetCidr: this.subnetCidr,
      ipv6SubnetCidr: this.ipv6SubnetCidr,
      dnsAddresses: [...this.dnsAddresses],
      gatewayFeedKeyHex: this.gatewayFeedKeyHex,
      maxDevicesPerMember: this.maxDevicesPerMember
    };
  }

  async _loadState() {
    if (!this.statePath) return;
    try {
      const raw = await fs.readFile(this.statePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.peers)) {
        throw new BridgePolicyError('Malformed peers.json state file', 'INVALID_STATE_FILE');
      }
      this._peers = parsed.peers.map((p) => ({
        memberId: String(p.memberId),
        deviceId: String(p.deviceId),
        wgPublicKeyBase64: String(p.wgPublicKeyBase64),
        assignedIpv4: String(p.assignedIpv4),
        assignedIpv6: p.assignedIpv6 ? String(p.assignedIpv6) : null,
        issuedAt: p.issuedAt,
        expiresAt: p.expiresAt,
        revokedAt: p.revokedAt ?? null,
        delegationCert: p.delegationCert || null
      }));
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        this._peers = [];
        return;
      }
      throw err;
    }
  }

  async _persistState() {
    if (!this.statePath) return;
    const dir = path.dirname(this.statePath);
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const serialized = `${JSON.stringify(
      {
        version: 1,
        peers: this._peers.map((p) => ({
          memberId: p.memberId,
          deviceId: p.deviceId,
          wgPublicKeyBase64: p.wgPublicKeyBase64,
          assignedIpv4: p.assignedIpv4,
          assignedIpv6: p.assignedIpv6,
          issuedAt: p.issuedAt,
          expiresAt: p.expiresAt,
          revokedAt: p.revokedAt,
          delegationCert: p.delegationCert
        }))
      },
      null,
      2
    )}\n`;
    this._tmpWriteCounter += 1;
    const tmpPath = `${this.statePath}.tmp-${process.pid}-${this._tmpWriteCounter}`;
    await fs.writeFile(tmpPath, serialized, { encoding: 'utf8', mode: 0o600 });
    await fs.chmod(tmpPath, 0o600);
    await fs.rename(tmpPath, this.statePath);
    await fs.chmod(this.statePath, 0o600);
  }

  async start() {
    await this._loadState();

    if (!this.wgPublicKeyBase64) {
      this.wgPublicKeyBase64 = await this.wgBackend.getPublicKey();
    }

    if (!this.meshNode.started) {
      await this.meshNode.start();
    }

    this._announceCore = await this.meshNode.openLocalFeed('vpn-gateway-announce', {
      valueEncoding: 'json'
    });
    this.gatewayFeedKeyHex = this._announceCore.key.toString('hex');

    const announcementBody = {
      version: 1,
      gatewayId: this.gatewayId,
      name: this.name,
      region: this.region,
      gatewayEd25519Pub: this.gatewayIdentity.ed25519Pub,
      gatewayWgPubBase64: this.wgPublicKeyBase64,
      wgEndpoint: this.wgEndpoint,
      subnetCidr: this.subnetCidr,
      ipv6SubnetCidr: this.ipv6SubnetCidr,
      dnsAddresses: [...this.dnsAddresses],
      gatewayFeedKeyHex: this.gatewayFeedKeyHex,
      maxDevicesPerMember: this.maxDevicesPerMember,
      announcedAt: this.nowFn()
    };
    const signature = signDomain(
      VPN_GATEWAY_ANNOUNCE_DOMAIN,
      announcementBody,
      this.gatewayIdentity.ed25519SeedHex
    );
    await this._announceCore.append({ ...announcementBody, signature });

    if (this.meshNode.swarm && this.meshNode.swarm.dht) {
      this._controlDht = this.meshNode.swarm.dht;
      this._ownsControlDht = false;
    } else {
      this._controlDht = new HyperDHT({ bootstrap: this.meshNode.bootstrap });
      await this._controlDht.ready();
      this._ownsControlDht = true;
    }

    const dhtKeyPair = HyperDHT.keyPair(Buffer.from(this.gatewayIdentity.ed25519SeedHex, 'hex'));
    this._dhtServer = this._controlDht.createServer((socket) => this._handleDhtSocket(socket));
    await this._dhtServer.listen(dhtKeyPair);

    await this.reconcilePeers();
    return this.getGatewayInfo();
  }

  _handleDhtSocket(socket) {
    const maxBytes = 128 * 1024;
    const chunks = [];
    let totalBytes = 0;
    let handled = false;

    const timer = setTimeout(() => {
      if (!handled && !socket.destroyed) {
        handled = true;
        socket.end(`${JSON.stringify({ ok: false, error: 'REQUEST_TIMEOUT' })}\n`);
      }
    }, 10000);
    if (typeof timer.unref === 'function') timer.unref();

    const respondAndClose = (obj) => {
      if (handled) return;
      handled = true;
      clearTimeout(timer);
      if (!socket.destroyed && socket.writable) {
        socket.end(`${JSON.stringify(obj)}\n`);
      }
    };

    const processRawLine = async (lineStr) => {
      let reqObj;
      try {
        reqObj = JSON.parse(lineStr);
      } catch {
        respondAndClose({ ok: false, error: 'INVALID_JSON' });
        return;
      }
      try {
        const res = await this.handleControlRequest(reqObj);
        respondAndClose(res);
      } catch (err) {
        respondAndClose({
          ok: false,
          error: (err && err.code) || 'INTERNAL_GATEWAY_ERROR',
          message: err ? err.message : 'Unknown error'
        });
      }
    };

    socket.on('error', () => {
      clearTimeout(timer);
    });

    socket.on('close', () => {
      clearTimeout(timer);
    });

    socket.on('data', (chunk) => {
      if (handled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        respondAndClose({ ok: false, error: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      chunks.push(buf);
      const joined = Buffer.concat(chunks);
      const nlIdx = joined.indexOf(0x0a);
      if (nlIdx >= 0) {
        const line = joined.subarray(0, nlIdx).toString('utf8').trim();
        processRawLine(line);
      }
    });

    socket.on('end', () => {
      if (handled) return;
      const line = Buffer.concat(chunks).toString('utf8').trim();
      if (line) {
        processRawLine(line);
      } else {
        respondAndClose({ ok: false, error: 'EMPTY_REQUEST' });
      }
    });
  }

  _isPeerActive(peer, members, now) {
    if (!peer || peer.revokedAt !== null) return false;
    if (typeof peer.expiresAt !== 'number' || peer.expiresAt <= now) return false;
    const member = members && members[peer.memberId];
    if (!member || member.active !== true) return false;
    if (
      peer.delegationCert &&
      peer.delegationCert.masterEd25519Pub &&
      member.ed25519Pub &&
      peer.delegationCert.masterEd25519Pub !== member.ed25519Pub
    ) {
      return false;
    }
    return true;
  }

  _peerAllowedIps(peer) {
    const ips = [`${peer.assignedIpv4}/32`];
    if (peer.assignedIpv6) {
      ips.push(`${peer.assignedIpv6}/128`);
    }
    return ips;
  }

  reconcilePeers() {
    const next = this._reconcileQueue.then(() => this._doReconcilePeers());
    this._reconcileQueue = next.catch(() => {});
    return next;
  }

  async _doReconcilePeers() {
    const now = this.nowFn();
    const snap = this.charterLedger.snapshot();
    const members = (snap && snap.members) || {};

    const desired = new Map();
    for (const peer of this._peers) {
      if (this._isPeerActive(peer, members, now)) {
        desired.set(peer.wgPublicKeyBase64, this._peerAllowedIps(peer));
      }
    }

    const current = await this.wgBackend.listPeers();
    let removedCount = 0;
    let updatedCount = 0;

    for (const pubKey of current.keys()) {
      if (!desired.has(pubKey)) {
        await this.wgBackend.removePeer(pubKey);
        removedCount += 1;
      }
    }

    for (const [pubKey, allowedIps] of desired.entries()) {
      const existingIps = current.get(pubKey);
      if (!existingIps || !arraysEqual(existingIps, allowedIps)) {
        await this.wgBackend.setPeer(pubKey, allowedIps);
        updatedCount += 1;
      }
    }

    await this._persistState();
    return {
      activeCount: desired.size,
      removedCount,
      updatedCount
    };
  }

  _allocateIpOffset(now, members) {
    const reservedActiveOrLive = new Set();
    const reservedAllStored = new Set();

    for (const peer of this._peers) {
      const ipInt = ipv4ToInt(peer.assignedIpv4);
      if (ipInt === null) continue;
      const offset = (ipInt - this._ipv4Subnet.networkInt) >>> 0;
      reservedAllStored.add(offset);
      if (this._isPeerActive(peer, members, now) || peer.revokedAt !== null) {
        // Keep active peers and explicit revoked records' slots untouched unless pool is full.
        reservedActiveOrLive.add(offset);
      }
    }

    for (let offset = this._ipv4Subnet.firstOffset; offset <= this._ipv4Subnet.lastOffset; offset += 1) {
      if (!reservedAllStored.has(offset)) {
        return offset;
      }
    }

    // Fallback: reclaim expired/inactive slots not currently active
    const activeOffsets = new Set();
    for (const peer of this._peers) {
      if (this._isPeerActive(peer, members, now)) {
        const ipInt = ipv4ToInt(peer.assignedIpv4);
        if (ipInt !== null) activeOffsets.add((ipInt - this._ipv4Subnet.networkInt) >>> 0);
      }
    }
    for (let offset = this._ipv4Subnet.firstOffset; offset <= this._ipv4Subnet.lastOffset; offset += 1) {
      if (!activeOffsets.has(offset)) {
        return offset;
      }
    }

    throw new BridgePolicyError('VPN IPv4 subnet address pool exhausted', 'SUBNET_EXHAUSTED');
  }

  _formatPeerView(peer) {
    return {
      memberId: peer.memberId,
      deviceId: peer.deviceId,
      wgPublicKeyBase64: peer.wgPublicKeyBase64,
      assignedIpv4: peer.assignedIpv4,
      addressCidr: `${peer.assignedIpv4}/${this._ipv4Subnet.prefix}`,
      assignedIpv6: peer.assignedIpv6,
      ipv6AddressCidr:
        peer.assignedIpv6 && this._ipv6Subnet
          ? `${peer.assignedIpv6}/${this._ipv6Subnet.prefix}`
          : null,
      issuedAt: peer.issuedAt,
      expiresAt: peer.expiresAt,
      revokedAt: peer.revokedAt
    };
  }

  _verifyAuthenticatedRequest(reqObj, expectedDomain, signedBodyFields) {
    const now = this.nowFn();
    if (
      typeof reqObj.gatewayEd25519Pub !== 'string' ||
      reqObj.gatewayEd25519Pub.toLowerCase() !== this.gatewayIdentity.ed25519Pub
    ) {
      throw new BridgeVerificationError('Gateway public key mismatch', 'GATEWAY_KEY_MISMATCH');
    }

    if (
      typeof reqObj.requestedAt !== 'number' ||
      !Number.isFinite(reqObj.requestedAt) ||
      Math.abs(now - reqObj.requestedAt) > 300
    ) {
      throw new BridgeVerificationError(
        'Control request timestamp is invalid or outside +/-300s window',
        'REQUEST_TIMESTAMP_EXPIRED'
      );
    }

    if (typeof reqObj.nonce !== 'string' || reqObj.nonce.length < 8 || reqObj.nonce.length > 128) {
      throw new BridgeVerificationError('Control request nonce is invalid', 'INVALID_NONCE');
    }

    if (typeof reqObj.memberId !== 'string' || !reqObj.memberId.trim()) {
      throw new BridgePolicyError('memberId is required', 'INVALID_MEMBER_ID');
    }

    const snap = this.charterLedger.snapshot();
    const members = (snap && snap.members) || {};
    const member = members[reqObj.memberId];
    if (!member || member.active !== true) {
      throw new BridgePolicyError('Member is not active in CharterLedger', 'MEMBER_NOT_ACTIVE');
    }

    const bodyToVerify = {};
    for (const key of signedBodyFields) {
      bodyToVerify[key] = reqObj[key];
    }

    if (
      typeof reqObj.signature !== 'string' ||
      !verifyDomain(expectedDomain, bodyToVerify, reqObj.signature, member.ed25519Pub)
    ) {
      throw new BridgeVerificationError(
        'Invalid member Ed25519 request signature',
        'INVALID_REQUEST_SIGNATURE'
      );
    }

    // Prune expired nonces and enforce replay protection
    for (const [k, exp] of this._seenNonces.entries()) {
      if (exp < now) this._seenNonces.delete(k);
    }
    const nonceKey = `${reqObj.memberId}:${reqObj.action}:${reqObj.nonce}`;
    if (this._seenNonces.has(nonceKey)) {
      throw new BridgeVerificationError('Control request nonce replay detected', 'NONCE_REPLAY');
    }
    this._seenNonces.set(nonceKey, now + 600);
    while (this._seenNonces.size > 16384) {
      const oldest = this._seenNonces.keys().next().value;
      this._seenNonces.delete(oldest);
    }

    return { now, member, members };
  }

  async handleControlRequest(reqObj) {
    if (!reqObj || typeof reqObj !== 'object' || typeof reqObj.action !== 'string') {
      throw new BridgeVerificationError('Malformed VPN control request', 'INVALID_CONTROL_REQUEST');
    }

    if (reqObj.action === 'info') {
      return { ok: true, ...this.getGatewayInfo() };
    }

    if (reqObj.action === 'enroll') {
      const { now, member, members } = this._verifyAuthenticatedRequest(
        reqObj,
        VPN_ENROLL_DOMAIN,
        ['action', 'gatewayEd25519Pub', 'memberId', 'deviceId', 'delegationCert', 'requestedAt', 'nonce']
      );

      if (typeof reqObj.deviceId !== 'string' || !reqObj.deviceId.trim()) {
        throw new BridgePolicyError('deviceId must be a non-empty string', 'INVALID_DEVICE_ID');
      }
      const deviceId = reqObj.deviceId.trim();
      const cert = reqObj.delegationCert;
      if (!cert || typeof cert !== 'object') {
        throw new BridgeVerificationError('delegationCert is required', 'INVALID_DELEGATION_CERT');
      }
      if (
        cert.memberId !== reqObj.memberId ||
        cert.deviceId !== deviceId ||
        cert.masterEd25519Pub !== member.ed25519Pub
      ) {
        throw new BridgeVerificationError(
          'delegationCert memberId, deviceId, or masterEd25519Pub mismatch',
          'INVALID_DELEGATION_CERT'
        );
      }

      const certPayload = {
        memberId: cert.memberId,
        masterEd25519Pub: cert.masterEd25519Pub,
        deviceId: cert.deviceId,
        deviceEd25519Pub: cert.deviceEd25519Pub,
        deviceX25519Pub: cert.deviceX25519Pub,
        scopes: cert.scopes,
        issuedAt: cert.issuedAt,
        expiresAt: cert.expiresAt
      };
      if (
        !verifyDomain('cw:device-delegation:v1', certPayload, cert.masterSignature, member.ed25519Pub)
      ) {
        throw new BridgeVerificationError(
          'delegationCert signature invalid',
          'INVALID_DELEGATION_CERT'
        );
      }
      if (
        !Array.isArray(cert.scopes) ||
        (!cert.scopes.includes('*') && !cert.scopes.includes(VPN_EXIT_SCOPE))
      ) {
        throw new BridgePolicyError(
          `delegationCert lacks required ${VPN_EXIT_SCOPE} scope`,
          'MISSING_VPN_EXIT_SCOPE'
        );
      }
      if (
        typeof cert.issuedAt !== 'number' ||
        typeof cert.expiresAt !== 'number' ||
        cert.issuedAt > now + 300 ||
        cert.expiresAt <= now
      ) {
        throw new BridgeVerificationError(
          'delegationCert is expired or not yet valid',
          'DELEGATION_CERT_EXPIRED'
        );
      }

      let wgPublicKeyBase64;
      try {
        wgPublicKeyBase64 = hexX25519ToWireGuardBase64(cert.deviceX25519Pub);
      } catch {
        throw new BridgeVerificationError(
          'delegationCert.deviceX25519Pub must be a 32-byte hex key',
          'INVALID_DELEGATION_CERT'
        );
      }

      const conflict = this._peers.find(
        (p) =>
          p.wgPublicKeyBase64 === wgPublicKeyBase64 &&
          !(p.memberId === reqObj.memberId && p.deviceId === deviceId)
      );
      if (conflict) {
        throw new BridgePolicyError(
          'WireGuard device public key is already registered to another device',
          'DUPLICATE_WG_PUBLIC_KEY'
        );
      }

      const existing = this._peers.find(
        (p) => p.memberId === reqObj.memberId && p.deviceId === deviceId
      );

      let targetPeer;
      if (existing) {
        const wasInactive = !this._isPeerActive(existing, members, now);
        if (wasInactive) {
          const activeCount = this._peers.filter(
            (p) => p.memberId === reqObj.memberId && p !== existing && this._isPeerActive(p, members, now)
          ).length;
          if (activeCount >= this.maxDevicesPerMember) {
            throw new BridgePolicyError(
              `Member ${reqObj.memberId} reached maxDevicesPerMember (${this.maxDevicesPerMember})`,
              'MAX_DEVICES_EXCEEDED'
            );
          }
        }
        existing.wgPublicKeyBase64 = wgPublicKeyBase64;
        if (this._ipv6Subnet) {
          if (!existing.assignedIpv6) {
            const offset = ipv4ToInt(existing.assignedIpv4) - this._ipv4Subnet.networkInt;
            existing.assignedIpv6 = bigIntToIpv6(this._ipv6Subnet.networkBigInt + BigInt(offset));
          }
        } else {
          existing.assignedIpv6 = null;
        }
        existing.issuedAt = cert.issuedAt;
        existing.expiresAt = cert.expiresAt;
        existing.revokedAt = null;
        existing.delegationCert = cert;
        targetPeer = existing;
      } else {
        const activeCount = this._peers.filter(
          (p) => p.memberId === reqObj.memberId && this._isPeerActive(p, members, now)
        ).length;
        if (activeCount >= this.maxDevicesPerMember) {
          throw new BridgePolicyError(
            `Member ${reqObj.memberId} reached maxDevicesPerMember (${this.maxDevicesPerMember})`,
            'MAX_DEVICES_EXCEEDED'
          );
        }

        const offset = this._allocateIpOffset(now, members);
        const assignedIpv4 = intToIpv4((this._ipv4Subnet.networkInt + offset) >>> 0);
        const assignedIpv6 = this._ipv6Subnet
          ? bigIntToIpv6(this._ipv6Subnet.networkBigInt + BigInt(offset))
          : null;

        targetPeer = {
          memberId: reqObj.memberId,
          deviceId,
          wgPublicKeyBase64,
          assignedIpv4,
          assignedIpv6,
          issuedAt: cert.issuedAt,
          expiresAt: cert.expiresAt,
          revokedAt: null,
          delegationCert: cert
        };
        this._peers.push(targetPeer);
      }

      await this.reconcilePeers();
      return {
        ok: true,
        peer: this._formatPeerView(targetPeer),
        gateway: this.getGatewayInfo()
      };
    }

    if (reqObj.action === 'list') {
      this._verifyAuthenticatedRequest(reqObj, VPN_LIST_DOMAIN, [
        'action',
        'gatewayEd25519Pub',
        'memberId',
        'requestedAt',
        'nonce'
      ]);
      const devices = this._peers
        .filter((p) => p.memberId === reqObj.memberId)
        .map((p) => this._formatPeerView(p));
      return {
        ok: true,
        memberId: reqObj.memberId,
        devices
      };
    }

    if (reqObj.action === 'revoke') {
      const { now, member } = this._verifyAuthenticatedRequest(reqObj, VPN_REVOKE_DOMAIN, [
        'action',
        'gatewayEd25519Pub',
        'memberId',
        'deviceId',
        'revocationCert',
        'requestedAt',
        'nonce'
      ]);

      if (typeof reqObj.deviceId !== 'string' || !reqObj.deviceId.trim()) {
        throw new BridgePolicyError('deviceId must be a non-empty string', 'INVALID_DEVICE_ID');
      }
      const deviceId = reqObj.deviceId.trim();

      if (reqObj.revocationCert !== null && reqObj.revocationCert !== undefined) {
        const rev = reqObj.revocationCert;
        if (
          !rev ||
          typeof rev !== 'object' ||
          rev.memberId !== reqObj.memberId ||
          rev.deviceId !== deviceId ||
          rev.masterEd25519Pub !== member.ed25519Pub
        ) {
          throw new BridgeVerificationError('Invalid revocationCert metadata', 'INVALID_REVOCATION_CERT');
        }
        const revPayload = {
          memberId: rev.memberId,
          masterEd25519Pub: rev.masterEd25519Pub,
          deviceId: rev.deviceId,
          reason: rev.reason,
          revokedAt: rev.revokedAt
        };
        if (
          !verifyDomain(
            'cw:device-revocation:v1',
            revPayload,
            rev.masterSignature,
            member.ed25519Pub
          )
        ) {
          throw new BridgeVerificationError(
            'Invalid revocationCert masterSignature',
            'INVALID_REVOCATION_CERT'
          );
        }
      }

      const peer = this._peers.find(
        (p) => p.memberId === reqObj.memberId && p.deviceId === deviceId
      );
      if (!peer) {
        throw new BridgePolicyError(`Device ${deviceId} not found for member`, 'DEVICE_NOT_FOUND');
      }
      if (peer.revokedAt === null) {
        peer.revokedAt = now;
      }

      await this.reconcilePeers();
      return {
        ok: true,
        deviceId,
        revoked: true,
        revokedAt: peer.revokedAt
      };
    }

    throw new BridgeVerificationError(
      `Unsupported VPN control action: ${reqObj.action}`,
      'UNSUPPORTED_ACTION'
    );
  }

  async startHttpServer({ host = '127.0.0.1', port = 0, maxBodyBytes = 131072 } = {}) {
    const sendJson = (res, statusCode, bodyObj) => {
      if (res.writableEnded) return;
      const encoded = JSON.stringify(bodyObj);
      res.writeHead(statusCode, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(encoded)
      });
      res.end(encoded);
    };

    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://localhost');

      if (req.method === 'GET' && reqUrl.pathname === '/healthz') {
        sendJson(res, 200, {
          ok: true,
          gatewayId: this.gatewayId,
          gatewayEd25519Pub: this.gatewayIdentity.ed25519Pub,
          gatewayFeedKeyHex: this.gatewayFeedKeyHex
        });
        return;
      }

      if (req.method === 'GET' && reqUrl.pathname === '/v1/info') {
        sendJson(res, 200, { ok: true, ...this.getGatewayInfo() });
        return;
      }

      const routeAction =
        reqUrl.pathname === '/v1/enroll'
          ? 'enroll'
          : reqUrl.pathname === '/v1/list'
            ? 'list'
            : reqUrl.pathname === '/v1/revoke'
              ? 'revoke'
              : null;

      if (req.method === 'POST' && routeAction) {
        const chunks = [];
        let totalBytes = 0;
        let aborted = false;

        req.on('data', (chunk) => {
          if (aborted) return;
          totalBytes += chunk.length;
          if (totalBytes > maxBodyBytes) {
            aborted = true;
            sendJson(res, 413, { ok: false, error: 'PAYLOAD_TOO_LARGE' });
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });

        req.on('end', async () => {
          if (aborted) return;
          let parsed;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            sendJson(res, 400, { ok: false, error: 'INVALID_JSON' });
            return;
          }
          if (!parsed || typeof parsed !== 'object') {
            sendJson(res, 400, { ok: false, error: 'INVALID_CONTROL_REQUEST' });
            return;
          }
          if (parsed.action && parsed.action !== routeAction) {
            sendJson(res, 400, { ok: false, error: 'ACTION_ROUTE_MISMATCH' });
            return;
          }
          const reqPayload = { ...parsed, action: routeAction };
          try {
            const result = await this.handleControlRequest(reqPayload);
            sendJson(res, 200, result);
          } catch (err) {
            if (err instanceof BridgeVerificationError) {
              sendJson(res, 401, { ok: false, error: err.code, message: err.message });
              return;
            }
            if (err instanceof BridgePolicyError) {
              const status =
                err.code === 'MEMBER_NOT_ACTIVE'
                  ? 403
                  : err.code === 'DEVICE_NOT_FOUND'
                    ? 404
                    : 422;
              sendJson(res, status, { ok: false, error: err.code, message: err.message });
              return;
            }
            sendJson(res, 500, { ok: false, error: 'INTERNAL_GATEWAY_ERROR' });
          }
        });

        req.on('error', () => {
          if (!aborted) {
            sendJson(res, 400, { ok: false, error: 'REQUEST_STREAM_ERROR' });
          }
        });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : port;
    this._httpServer = server;

    return {
      host,
      port: boundPort,
      url: `http://${host}:${boundPort}`,
      close: () =>
        new Promise((resolve, reject) => {
          if (this._httpServer !== server) {
            resolve();
            return;
          }
          this._httpServer = null;
          server.close((err) => (err ? reject(err) : resolve()));
          if (typeof server.closeAllConnections === 'function') {
            server.closeAllConnections();
          }
        })
    };
  }

  async close() {
    if (this._httpServer) {
      const srv = this._httpServer;
      this._httpServer = null;
      await new Promise((resolve) => {
        srv.close(() => resolve());
        if (typeof srv.closeAllConnections === 'function') {
          srv.closeAllConnections();
        }
      });
    }
    if (this._dhtServer) {
      const srv = this._dhtServer;
      this._dhtServer = null;
      await srv.close().catch(() => {});
    }
    if (this._controlDht) {
      const dht = this._controlDht;
      const owns = this._ownsControlDht;
      this._controlDht = null;
      this._ownsControlDht = false;
      if (owns) {
        await dht.destroy().catch(() => {});
      }
    }
  }
}

module.exports = {
  VPN_EXIT_SCOPE,
  VPN_ENROLL_DOMAIN,
  VPN_LIST_DOMAIN,
  VPN_REVOKE_DOMAIN,
  VPN_GATEWAY_ANNOUNCE_DOMAIN,
  DEFAULT_VPN_SUBNET_CIDR,
  DEFAULT_VPN_MAX_DEVICES,
  DEFAULT_VPN_DEVICE_TTL_DAYS,
  hexX25519ToWireGuardBase64,
  wireGuardBase64ToHexX25519,
  deriveWireGuardPublicKeyBase64,
  renderWireGuardClientConfig,
  createSignedVpnEnrollRequest,
  createSignedVpnListRequest,
  createSignedVpnRevokeRequest,
  verifyVpnGatewayAnnouncement,
  sendVpnControlRequestOverDht,
  sendVpnControlRequestOverHttp,
  WgCliBackend,
  InMemoryWgBackend,
  WireGuardVpnGateway
};
