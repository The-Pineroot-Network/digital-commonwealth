#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { parseArgs } = require('node:util');

const { CharterLedger, generateEd25519Keypair } = require('../packages/charter');
const { OperatorMeshNode, parseNumericEndpoint } = require('../packages/mesh');
const {
  DEFAULT_VPN_MAX_DEVICES,
  DEFAULT_VPN_SUBNET_CIDR,
  InMemoryWgBackend,
  WgCliBackend,
  WireGuardVpnGateway,
  wireGuardBase64ToHexX25519
} = require('../bridges/wireguard/wireguard_vpn_gateway');

const DEFAULT_DATA_DIR = '/var/lib/commonwealth-vpn-gateway';
const DEFAULT_GATEWAY_ID = 'vpn-gateway';
const DEFAULT_NAME = 'exit';
const DEFAULT_WG_INTERFACE = 'wg0';
const DEFAULT_CONTROL_BIND_HOST = '127.0.0.1';
const DEFAULT_CONTROL_PORT = 49743;
const DEFAULT_RECONCILE_INTERVAL_MS = 30000;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

const USAGE_TEXT = `The Pineroot Network charter-governed WireGuard exit gateway daemon

Usage:
  vpn_gateway_daemon.js [options]

Options:
  --data-dir <dir>              Persistent state directory (env: CW_VPN_DATA_DIR, default: /var/lib/commonwealth-vpn-gateway)
  --gateway-id <id>             Gateway identifier (env: CW_VPN_GATEWAY_ID, default: vpn-gateway)
  --name <name>                 Gateway display name (env: CW_VPN_NAME, default: exit)
  --region <region>             Gateway region label (env: CW_VPN_REGION, default: "")
  --bootstrap <ip:port[,...]>   Comma-separated numeric HyperDHT bootstrap endpoints (env: CW_BOOTSTRAP, required)
  --charter-feed <64-hex>       64-char hex charter Hypercore feed key (env: CW_CHARTER_FEED_KEY, required)
  --charter-pub <64-hex>        Expected 64-char hex charter root Ed25519 public key (env: CW_CHARTER_PUB_HEX)
  --wg-interface <iface>        WireGuard kernel interface name (env: CW_VPN_WG_INTERFACE, default: wg0)
  --wg-endpoint <host:port>     Public WireGuard endpoint host:port (env: CW_VPN_WG_ENDPOINT, required)
  --wg-public-key <base64>      Optional 44-char WireGuard base64 public key override (env: CW_VPN_WG_PUBLIC_KEY)
  --subnet-cidr <cidr>          IPv4 tunnel subnet CIDR (env: CW_VPN_SUBNET_CIDR, default: 10.66.0.0/24)
  --ipv6-subnet-cidr <cidr>     Optional IPv6 tunnel subnet CIDR (env: CW_VPN_IPV6_SUBNET_CIDR)
  --dns <ip[,...]>              Optional comma-separated DNS server IPs (env: CW_VPN_DNS)
  --max-devices <n>             Max active devices per member (env: CW_VPN_MAX_DEVICES, default: 5)
  --reconcile-interval-ms <ms>  Charter sync and peer reconcile interval in ms (env: CW_VPN_RECONCILE_INTERVAL_MS, default: 30000)
  --swarm-host <ip>             Public IP for OperatorMeshNode swarmHost (env: CW_SWARM_HOST)
  --swarm-port <port>           Fixed Hyperswarm UDP port 0..65535 (env: CW_SWARM_PORT, default: 0)
  --control-bind-host <host>    Control HTTP bind host (env: CW_VPN_CONTROL_BIND_HOST, default: 127.0.0.1)
  --control-port <port>         Control HTTP port 0..65535 (env: CW_VPN_CONTROL_PORT, default: 49743)
  --mock-wg                     Use in-memory WireGuard backend instead of wg CLI (env: CW_VPN_MOCK_WG=1)
  -h, --help                    Show this help text and exit
`;

function nonEmptyString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function dedupePreserveOrder(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function parsePort(rawPort, label) {
  if (typeof rawPort === 'number') {
    if (!Number.isInteger(rawPort) || rawPort < 0 || rawPort > 65535) {
      throw new Error(`${label} must be an integer 0..65535, got: ${rawPort}`);
    }
    return rawPort;
  }
  const text = String(rawPort).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`${label} must be an integer 0..65535, got: ${rawPort}`);
  }
  const port = Number(text);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`${label} must be an integer 0..65535, got: ${rawPort}`);
  }
  return port;
}

function parsePositiveInt(rawVal, label, min = 1) {
  if (typeof rawVal === 'number') {
    if (!Number.isInteger(rawVal) || rawVal < min) {
      throw new Error(`${label} must be an integer >= ${min}, got: ${rawVal}`);
    }
    return rawVal;
  }
  const text = String(rawVal).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`${label} must be an integer >= ${min}, got: ${rawVal}`);
  }
  const num = Number(text);
  if (!Number.isInteger(num) || num < min) {
    throw new Error(`${label} must be an integer >= ${min}, got: ${rawVal}`);
  }
  return num;
}

function parseBootstrapEndpoints(rawBootstrap) {
  if (Array.isArray(rawBootstrap)) {
    const items = rawBootstrap.map((ep) => String(ep).trim()).filter(Boolean);
    if (items.length === 0) {
      throw new Error('--bootstrap / CW_BOOTSTRAP requires at least one numeric ip:port endpoint');
    }
    return dedupePreserveOrder(items.map((ep) => parseNumericEndpoint(ep).formatted));
  }
  const text = nonEmptyString(rawBootstrap);
  if (!text) {
    throw new Error('--bootstrap / CW_BOOTSTRAP requires at least one numeric ip:port endpoint');
  }
  const items = text
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (items.length === 0) {
    throw new Error('--bootstrap / CW_BOOTSTRAP requires at least one numeric ip:port endpoint');
  }
  return dedupePreserveOrder(items.map((ep) => parseNumericEndpoint(ep).formatted));
}

function validateHex64(value, label) {
  const clean = nonEmptyString(value);
  if (!clean || !HEX_64_RE.test(clean)) {
    throw new Error(`${label} must be a 64-character hex string`);
  }
  return clean.toLowerCase();
}

function parseDnsList(rawDns) {
  if (Array.isArray(rawDns)) {
    return rawDns.map((d) => String(d).trim()).filter(Boolean);
  }
  const clean = nonEmptyString(rawDns);
  if (!clean) return null;
  const parts = clean
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : null;
}

/**
 * Parse CLI arguments and environment variables for the WireGuard VPN gateway daemon.
 *
 * @param {string[]} [argv]
 * @param {Record<string, string|undefined>} [env]
 * @returns {object}
 */
function parseVpnGatewayConfig(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({
    args: argv,
    options: {
      'data-dir': { type: 'string' },
      'gateway-id': { type: 'string' },
      name: { type: 'string' },
      region: { type: 'string' },
      bootstrap: { type: 'string' },
      'charter-feed': { type: 'string' },
      'charter-pub': { type: 'string' },
      'wg-interface': { type: 'string' },
      'wg-endpoint': { type: 'string' },
      'wg-public-key': { type: 'string' },
      'subnet-cidr': { type: 'string' },
      'ipv6-subnet-cidr': { type: 'string' },
      dns: { type: 'string' },
      'max-devices': { type: 'string' },
      'reconcile-interval-ms': { type: 'string' },
      'swarm-host': { type: 'string' },
      'swarm-port': { type: 'string' },
      'control-bind-host': { type: 'string' },
      'control-port': { type: 'string' },
      'mock-wg': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false }
    },
    allowPositionals: false
  });

  if (values.help) {
    return { help: true };
  }

  const dataDir = path.resolve(
    nonEmptyString(values['data-dir']) ||
      nonEmptyString(env.CW_VPN_DATA_DIR) ||
      DEFAULT_DATA_DIR
  );

  const gatewayId =
    nonEmptyString(values['gateway-id']) ||
    nonEmptyString(env.CW_VPN_GATEWAY_ID) ||
    DEFAULT_GATEWAY_ID;

  const name =
    nonEmptyString(values.name) ||
    nonEmptyString(env.CW_VPN_NAME) ||
    DEFAULT_NAME;

  const region =
    values.region !== undefined
      ? String(values.region).trim()
      : nonEmptyString(env.CW_VPN_REGION) || '';

  const bootstrap = parseBootstrapEndpoints(
    values.bootstrap !== undefined ? values.bootstrap : env.CW_BOOTSTRAP || ''
  );

  const rawCharterFeed =
    nonEmptyString(values['charter-feed']) || nonEmptyString(env.CW_CHARTER_FEED_KEY);
  if (!rawCharterFeed) {
    throw new Error('--charter-feed / CW_CHARTER_FEED_KEY is required');
  }
  const charterFeedKeyHex = validateHex64(rawCharterFeed, 'charter-feed');

  const rawCharterPub =
    nonEmptyString(values['charter-pub']) || nonEmptyString(env.CW_CHARTER_PUB_HEX);
  const charterPubHex = rawCharterPub ? validateHex64(rawCharterPub, 'charter-pub') : null;

  const wgInterface =
    nonEmptyString(values['wg-interface']) ||
    nonEmptyString(env.CW_VPN_WG_INTERFACE) ||
    DEFAULT_WG_INTERFACE;

  const wgEndpoint =
    nonEmptyString(values['wg-endpoint']) || nonEmptyString(env.CW_VPN_WG_ENDPOINT);
  if (!wgEndpoint) {
    throw new Error('--wg-endpoint / CW_VPN_WG_ENDPOINT is required');
  }

  const wgPublicKeyBase64 =
    nonEmptyString(values['wg-public-key']) || nonEmptyString(env.CW_VPN_WG_PUBLIC_KEY) || null;
  if (wgPublicKeyBase64) {
    wireGuardBase64ToHexX25519(wgPublicKeyBase64);
  }

  const subnetCidr =
    nonEmptyString(values['subnet-cidr']) ||
    nonEmptyString(env.CW_VPN_SUBNET_CIDR) ||
    DEFAULT_VPN_SUBNET_CIDR;

  const ipv6SubnetCidr =
    nonEmptyString(values['ipv6-subnet-cidr']) ||
    nonEmptyString(env.CW_VPN_IPV6_SUBNET_CIDR) ||
    null;

  const dnsAddresses = parseDnsList(
    values.dns !== undefined ? values.dns : env.CW_VPN_DNS
  );

  const maxDevicesPerMember = parsePositiveInt(
    nonEmptyString(values['max-devices']) ||
      nonEmptyString(env.CW_VPN_MAX_DEVICES) ||
      String(DEFAULT_VPN_MAX_DEVICES),
    'max-devices',
    1
  );

  const reconcileIntervalMs = parsePositiveInt(
    nonEmptyString(values['reconcile-interval-ms']) ||
      nonEmptyString(env.CW_VPN_RECONCILE_INTERVAL_MS) ||
      String(DEFAULT_RECONCILE_INTERVAL_MS),
    'reconcile-interval-ms',
    0
  );

  const swarmHost =
    nonEmptyString(values['swarm-host']) || nonEmptyString(env.CW_SWARM_HOST) || null;
  if (swarmHost && (!net.isIP(swarmHost) || swarmHost === '0.0.0.0' || swarmHost === '::')) {
    throw new Error(`swarm-host must be a concrete non-wildcard IP address, got: ${swarmHost}`);
  }

  const swarmPort = parsePort(
    nonEmptyString(values['swarm-port']) || nonEmptyString(env.CW_SWARM_PORT) || '0',
    'swarm-port'
  );

  const controlBindHost =
    nonEmptyString(values['control-bind-host']) ||
    nonEmptyString(env.CW_VPN_CONTROL_BIND_HOST) ||
    DEFAULT_CONTROL_BIND_HOST;

  const controlPort = parsePort(
    nonEmptyString(values['control-port']) ||
      nonEmptyString(env.CW_VPN_CONTROL_PORT) ||
      String(DEFAULT_CONTROL_PORT),
    'control-port'
  );

  const mockWg = Boolean(
    values['mock-wg'] ||
      env.CW_VPN_MOCK_WG === '1' ||
      env.CW_VPN_MOCK_WG === 'true'
  );

  return {
    help: false,
    dataDir,
    gatewayId,
    name,
    region,
    bootstrap,
    charterFeedKeyHex,
    charterPubHex,
    wgInterface,
    wgEndpoint,
    wgPublicKeyBase64,
    subnetCidr,
    ipv6SubnetCidr,
    dnsAddresses,
    maxDevicesPerMember,
    reconcileIntervalMs,
    swarmHost,
    swarmPort,
    controlBindHost,
    controlPort,
    mockWg
  };
}

async function ensurePrivateDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true, mode: 0o700 });
  await fs.chmod(dirPath, 0o700);
}

async function loadOrCreateGatewayIdentity(identityPath, defaultId) {
  try {
    const raw = await fs.readFile(identityPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      !HEX_64_RE.test(String(parsed.ed25519SeedHex || '')) ||
      !HEX_64_RE.test(String(parsed.ed25519Pub || ''))
    ) {
      throw new Error(`Invalid gateway identity file at ${identityPath}`);
    }
    await fs.chmod(identityPath, 0o600);
    return {
      id: parsed.id,
      ed25519SeedHex: parsed.ed25519SeedHex.toLowerCase(),
      ed25519Pub: parsed.ed25519Pub.toLowerCase()
    };
  } catch (err) {
    if (!err || err.code !== 'ENOENT') {
      throw err;
    }
  }

  const kp = generateEd25519Keypair();
  const identity = {
    id: defaultId,
    ed25519SeedHex: kp.seedHex,
    ed25519Pub: kp.publicKeyHex
  };
  await fs.writeFile(identityPath, `${JSON.stringify(identity, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
  });
  await fs.chmod(identityPath, 0o600);
  return identity;
}

/**
 * Start the charter-governed WireGuard VPN gateway daemon.
 *
 * @param {object} config
 * @returns {Promise<object>}
 */
async function startVpnGatewayDaemon(config = {}) {
  const dataDir = path.resolve(nonEmptyString(config.dataDir) || DEFAULT_DATA_DIR);
  const gatewayId = nonEmptyString(config.gatewayId) || DEFAULT_GATEWAY_ID;
  const name = nonEmptyString(config.name) || DEFAULT_NAME;
  const region = config.region !== undefined ? String(config.region).trim() : '';
  const bootstrap = parseBootstrapEndpoints(config.bootstrap || []);
  const charterFeedKeyHex = validateHex64(config.charterFeedKeyHex, 'charterFeedKeyHex');
  const charterPubHex = config.charterPubHex
    ? validateHex64(config.charterPubHex, 'charterPubHex')
    : null;
  const wgInterface = nonEmptyString(config.wgInterface) || DEFAULT_WG_INTERFACE;
  const wgEndpoint = nonEmptyString(config.wgEndpoint);
  if (!wgEndpoint) {
    throw new Error('wgEndpoint is required');
  }
  const wgPublicKeyBase64 = nonEmptyString(config.wgPublicKeyBase64) || null;
  if (wgPublicKeyBase64) {
    wireGuardBase64ToHexX25519(wgPublicKeyBase64);
  }
  const subnetCidr = nonEmptyString(config.subnetCidr) || DEFAULT_VPN_SUBNET_CIDR;
  const ipv6SubnetCidr = nonEmptyString(config.ipv6SubnetCidr) || null;
  const dnsAddresses = parseDnsList(config.dnsAddresses);
  const maxDevicesPerMember = parsePositiveInt(
    config.maxDevicesPerMember !== undefined ? config.maxDevicesPerMember : DEFAULT_VPN_MAX_DEVICES,
    'maxDevicesPerMember',
    1
  );
  const reconcileIntervalMs = parsePositiveInt(
    config.reconcileIntervalMs !== undefined
      ? config.reconcileIntervalMs
      : DEFAULT_RECONCILE_INTERVAL_MS,
    'reconcileIntervalMs',
    0
  );
  const swarmHost = nonEmptyString(config.swarmHost) || null;
  const swarmPort = parsePort(
    config.swarmPort !== undefined ? config.swarmPort : 0,
    'swarmPort'
  );
  const controlBindHost = nonEmptyString(config.controlBindHost) || DEFAULT_CONTROL_BIND_HOST;
  const controlPort = parsePort(
    config.controlPort !== undefined ? config.controlPort : DEFAULT_CONTROL_PORT,
    'controlPort'
  );
  const mockWg = Boolean(config.mockWg);

  const meshDir = path.join(dataDir, 'mesh');
  await ensurePrivateDir(dataDir);
  await ensurePrivateDir(meshDir);

  const gatewayIdentity = await loadOrCreateGatewayIdentity(
    path.join(dataDir, 'gateway-identity.json'),
    gatewayId
  );

  const charterCachePath = path.join(dataDir, 'charter-cache.json');
  let charterLedger = new CharterLedger();
  let hasCachedLedger = false;
  try {
    const rawCache = await fs.readFile(charterCachePath, 'utf8');
    const parsedCache = JSON.parse(rawCache);
    if (parsedCache && Array.isArray(parsedCache.entries) && parsedCache.entries.length > 0) {
      const cachedLedger = CharterLedger.fromEntries(parsedCache.entries);
      if (
        charterPubHex &&
        cachedLedger._initialized &&
        cachedLedger.snapshot().charterPub !== charterPubHex
      ) {
        throw new Error('CHARTER_PUB_MISMATCH');
      }
      charterLedger = cachedLedger;
      hasCachedLedger = true;
    }
  } catch (err) {
    if (err && err.message === 'CHARTER_PUB_MISMATCH') {
      throw err;
    }
    if (!err || err.code !== 'ENOENT') {
      throw err;
    }
  }

  const meshNode = new OperatorMeshNode({
    nodeId: `pineroot-${gatewayId}`,
    storageDir: meshDir,
    bootstrap,
    swarmPort,
    swarmHost,
    firewalled: !(swarmPort > 0)
  });

  let gateway = null;
  let httpHandle = null;
  let syncInFlight = null;
  let reconcileTimer = null;
  let attachedReplica = null;
  let closed = false;

  const onReplicaAppend = () => {
    if (closed) return;
    syncCharterLedger({ minBlocks: 0, timeoutMs: 3000 })
      .then(() => gateway && gateway.reconcilePeers())
      .catch(() => {});
  };

  const performCharterSync = async ({ minBlocks = 0, timeoutMs = 6000 } = {}) => {
    const replica = await meshNode.openRemoteReplica(charterFeedKeyHex, 'charter-replica', {
      valueEncoding: 'json'
    });
    if (attachedReplica !== replica) {
      if (attachedReplica && typeof attachedReplica.removeListener === 'function') {
        attachedReplica.removeListener('append', onReplicaAppend);
      }
      attachedReplica = replica;
      replica.on('append', onReplicaAppend);
    }

    const deadline = Date.now() + timeoutMs;

    const waitUpdate = async (budgetMs) => {
      if (budgetMs <= 0 || replica.closed) return false;
      let timer = null;
      try {
        const res = await Promise.race([
          replica.update({ wait: true }).catch(() => false),
          new Promise((resolve) => {
            timer = setTimeout(() => resolve(false), budgetMs);
          })
        ]);
        return Boolean(res);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    await replica.update({ wait: false }).catch(() => false);
    const targetMin = minBlocks > 0 ? minBlocks : replica.length === 0 ? 1 : 0;
    if (replica.length < targetMin) {
      while (replica.length < targetMin && Date.now() < deadline && !replica.closed) {
        const remaining = Math.max(50, deadline - Date.now());
        const updated = await waitUpdate(remaining);
        if (!updated && replica.length < targetMin) {
          const sleepMs = Math.min(100, Math.max(10, deadline - Date.now()));
          if (sleepMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, sleepMs));
          }
        }
      }
    } else if (minBlocks === 0 && meshNode.activeSockets.size === 0) {
      await waitUpdate(Math.min(timeoutMs, 1500));
    }

    const totalBlocks = replica.length;
    if (totalBlocks === 0) {
      if (minBlocks > 0 && !hasCachedLedger) {
        throw new Error(`Charter feed ${charterFeedKeyHex} unavailable (0 blocks synced)`);
      }
      return charterLedger;
    }

    const entries = [];
    for (let i = 0; i < totalBlocks; i += 1) {
      const remaining = Math.max(100, deadline - Date.now());
      const entry = await replica.get(i, { wait: true, timeout: remaining }).catch(() => null);
      if (entry !== null && entry !== undefined) {
        entries.push(entry);
      }
    }

    if (entries.length === 0) {
      if (minBlocks > 0 && !hasCachedLedger) {
        throw new Error(`Charter feed ${charterFeedKeyHex} returned 0 readable entries`);
      }
      return charterLedger;
    }

    const nextLedger = CharterLedger.fromEntries(entries);
    if (
      charterPubHex &&
      nextLedger._initialized &&
      nextLedger.snapshot().charterPub !== charterPubHex
    ) {
      throw new Error('CHARTER_PUB_MISMATCH');
    }

    await fs.writeFile(
      charterCachePath,
      `${JSON.stringify({ version: 1, entries }, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 }
    );
    await fs.chmod(charterCachePath, 0o600);

    charterLedger = nextLedger;
    hasCachedLedger = true;
    if (gateway) {
      gateway.charterLedger = nextLedger;
    }
    return nextLedger;
  };

  const syncCharterLedger = (opts = {}) => {
    const prev = syncInFlight || Promise.resolve();
    const next = prev.then(() => performCharterSync(opts));
    const tail = next.catch(() => {});
    syncInFlight = tail;
    tail.then(() => {
      if (syncInFlight === tail) {
        syncInFlight = null;
      }
    });
    return next;
  };

  try {
    await meshNode.start();
    await syncCharterLedger({ minBlocks: 1, timeoutMs: 8000 });

    const wgBackend =
      config.wgBackend ||
      (mockWg
        ? new InMemoryWgBackend({ publicKeyBase64: wgPublicKeyBase64 })
        : new WgCliBackend({ interfaceName: wgInterface }));

    gateway = new WireGuardVpnGateway({
      meshNode,
      charterLedger,
      gatewayIdentity,
      gatewayId,
      name,
      region,
      wgInterface,
      wgEndpoint,
      wgPublicKeyBase64,
      subnetCidr,
      ipv6SubnetCidr,
      dnsAddresses,
      maxDevicesPerMember,
      statePath: path.join(dataDir, 'peers.json'),
      wgBackend
    });

    await gateway.start();
    httpHandle = await gateway.startHttpServer({
      host: controlBindHost,
      port: controlPort
    });

    if (reconcileIntervalMs > 0) {
      reconcileTimer = setInterval(() => {
        if (closed) return;
        syncCharterLedger({ minBlocks: 0, timeoutMs: 3000 })
          .then(() => gateway && gateway.reconcilePeers())
          .catch(() => {});
      }, reconcileIntervalMs);
      if (typeof reconcileTimer.unref === 'function') {
        reconcileTimer.unref();
      }
    }

    const swarmEndpoint =
      swarmPort > 0 ? `${swarmHost || controlBindHost}:${swarmPort}` : null;

    const info = gateway.getGatewayInfo();
    const gatewayInfoPath = path.join(dataDir, 'gateway-info.json');
    const gatewayInfo = {
      ...info,
      controlUrl: httpHandle.url,
      swarmEndpoint
    };
    await fs.writeFile(gatewayInfoPath, `${JSON.stringify(gatewayInfo, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o644
    });
    await fs.chmod(gatewayInfoPath, 0o644);

    const snap = gateway.charterLedger.snapshot();
    const activeCharterMembers = Object.values((snap && snap.members) || {}).filter(
      (m) => m && m.active === true
    ).length;

    let closePromise = null;
    const close = () => {
      if (!closePromise) {
        closed = true;
        closePromise = (async () => {
          if (reconcileTimer) {
            clearInterval(reconcileTimer);
            reconcileTimer = null;
          }
          if (attachedReplica && typeof attachedReplica.removeListener === 'function') {
            attachedReplica.removeListener('append', onReplicaAppend);
            attachedReplica = null;
          }
          if (httpHandle && typeof httpHandle.close === 'function') {
            await httpHandle.close().catch(() => {});
          }
          if (gateway && typeof gateway.close === 'function') {
            await gateway.close().catch(() => {});
          }
          await meshNode.close().catch(() => {});
        })();
      }
      return closePromise;
    };

    return {
      ...info,
      controlUrl: httpHandle.url,
      swarmEndpoint,
      activeCharterMembers,
      gatewayInfoPath,
      gateway,
      meshNode,
      httpHandle,
      syncCharterLedger,
      close
    };
  } catch (err) {
    closed = true;
    if (reconcileTimer) {
      clearInterval(reconcileTimer);
      reconcileTimer = null;
    }
    if (attachedReplica && typeof attachedReplica.removeListener === 'function') {
      attachedReplica.removeListener('append', onReplicaAppend);
      attachedReplica = null;
    }
    if (httpHandle && typeof httpHandle.close === 'function') {
      await httpHandle.close().catch(() => {});
    }
    if (gateway && typeof gateway.close === 'function') {
      await gateway.close().catch(() => {});
    }
    await meshNode.close().catch(() => {});
    throw err;
  }
}

async function main() {
  const parsed = parseVpnGatewayConfig(process.argv.slice(2), process.env);
  if (parsed.help) {
    process.stdout.write(USAGE_TEXT);
    process.exit(0);
  }

  const daemon = await startVpnGatewayDaemon(parsed);
  let shuttingDown = false;

  const handleSignal = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await daemon.close();
    process.exit(0);
  };

  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  process.stdout.write(
    `${JSON.stringify({
      event: 'vpn_gateway_ready',
      gatewayId: daemon.gatewayId,
      name: daemon.name,
      region: daemon.region,
      gatewayEd25519Pub: daemon.gatewayEd25519Pub,
      gatewayWgPubBase64: daemon.gatewayWgPubBase64,
      gatewayFeedKeyHex: daemon.gatewayFeedKeyHex,
      wgEndpoint: daemon.wgEndpoint,
      subnetCidr: daemon.subnetCidr,
      ipv6SubnetCidr: daemon.ipv6SubnetCidr,
      dnsAddresses: daemon.dnsAddresses,
      controlUrl: daemon.controlUrl,
      swarmEndpoint: daemon.swarmEndpoint,
      activeCharterMembers: daemon.activeCharterMembers
    })}\n`
  );
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`${err && err.stack ? err.stack : String(err)}\n`);
    process.exit(1);
  });
}

module.exports = {
  parseVpnGatewayConfig,
  startVpnGatewayDaemon
};
