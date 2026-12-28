#!/usr/bin/env node
'use strict';

const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const net = require('node:net');
const path = require('node:path');
const { parseArgs } = require('node:util');

const { CharterLedger, generateEd25519Keypair } = require('../packages/charter');
const { OperatorMeshNode, parseNumericEndpoint } = require('../packages/mesh');
const {
  DEFAULT_MAIL_DOMAIN,
  DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR,
  DEFAULT_RESEND_API_BASE,
  ResendMailBridge,
  decodeSvixSecret
} = require('../bridges/resend/resend_mail_bridge');

const DEFAULT_DATA_DIR = '/var/lib/commonwealth-mail-bridge';
const DEFAULT_BIND_HOST = '127.0.0.1';
const DEFAULT_WEBHOOK_PORT = 49741;
const DEFAULT_WEBHOOK_PATH = '/webhooks/resend';
const DEFAULT_OUTBOUND_PATH = '/v1/outbound';
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

const USAGE_TEXT = `The Pineroot Network zero-plaintext inbound/outbound mail bridge

Usage:
  mail_bridge_daemon.js [options]

Options:
  --data-dir <dir>                Persistent state directory (env: CW_MAIL_BRIDGE_DATA_DIR, default: /var/lib/commonwealth-mail-bridge)
  --domain <domain>               Mail domain (env: CW_MAIL_DOMAIN, default: pineroot.net)
  --bootstrap <ip:port[,...]>     Comma-separated numeric HyperDHT bootstrap endpoints (env: CW_BOOTSTRAP, required)
  --charter-feed <64-hex>         64-char hex charter Hypercore feed key (env: CW_CHARTER_FEED_KEY, required)
  --charter-pub <64-hex>          Expected 64-char hex charter root Ed25519 public key (env: CW_CHARTER_PUB_HEX)
  --bind-host <host>              Webhook HTTP bind host (env: CW_WEBHOOK_BIND_HOST, default: 127.0.0.1)
  --webhook-port <port>           Webhook HTTP port 0..65535 (env: CW_WEBHOOK_PORT, default: 49741)
  --webhook-path <path>           Webhook HTTP POST path (env: CW_WEBHOOK_PATH, default: /webhooks/resend)
  --enable-outbound-relay         Enable authenticated outbound mail relay (env: CW_ENABLE_OUTBOUND_RELAY=1|true, default: false)
  --outbound-path <path>          Outbound relay HTTP POST path (env: CW_OUTBOUND_PATH, default: /v1/outbound)
  --outbound-rate-limit <n>       Per-member outbound messages per hour (env: CW_OUTBOUND_RATE_LIMIT_PER_HOUR, default: 20)
  --swarm-host <ip>               Public IP for OperatorMeshNode swarmHost (env: CW_SWARM_HOST)
  --swarm-port <port>             Fixed Hyperswarm UDP port 0..65535 (env: CW_SWARM_PORT, default: 0)
  --api-base-url <url>            Resend API base URL (env: CW_RESEND_API_BASE, default: https://api.resend.com)
  --receiving-api-key-file <path> File containing Resend receiving API key (env: CW_RESEND_RECEIVING_API_KEY / CW_RESEND_API_KEY)
  --send-api-key-file <path>      Optional file containing Resend send API key (env: CW_RESEND_SEND_API_KEY_FILE / CW_RESEND_SEND_API_KEY)
  --webhook-secret-file <path>    File containing Svix whsec_ webhook signing secret (env: CW_RESEND_WEBHOOK_SECRET)
  -h, --help                      Show this help text and exit
`;

function nonEmptyString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseBooleanEnv(value) {
  const clean = nonEmptyString(value);
  if (!clean) return false;
  const lower = clean.toLowerCase();
  if (lower === '1' || lower === 'true') return true;
  if (lower === '0' || lower === 'false') return false;
  throw new Error(`CW_ENABLE_OUTBOUND_RELAY must be 1, true, 0, or false, got: ${value}`);
}

function parsePositiveInt(raw, label) {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw <= 0) {
      throw new Error(`${label} must be a positive integer, got: ${raw}`);
    }
    return raw;
  }
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(`${label} must be a positive integer, got: ${raw}`);
  }
  const val = Number(text);
  if (!Number.isInteger(val) || val <= 0) {
    throw new Error(`${label} must be a positive integer, got: ${raw}`);
  }
  return val;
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

function readSecretFileSync(filePath, label) {
  const resolved = path.resolve(filePath);
  let raw;
  try {
    raw = fsSync.readFileSync(resolved, 'utf8');
  } catch (err) {
    throw new Error(`Failed to read ${label} (${resolved}): ${err.message}`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`${label} (${resolved}) is empty`);
  }
  return trimmed;
}

function validateHex64(value, label) {
  const clean = nonEmptyString(value);
  if (!clean || !HEX_64_RE.test(clean)) {
    throw new Error(`${label} must be a 64-character hex string`);
  }
  return clean.toLowerCase();
}

/**
 * Parse CLI arguments and environment variables for the mail bridge daemon.
 *
 * @param {string[]} [argv]
 * @param {Record<string, string|undefined>} [env]
 * @returns {object}
 */
function parseMailBridgeConfig(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({
    args: argv,
    options: {
      'data-dir': { type: 'string' },
      domain: { type: 'string' },
      bootstrap: { type: 'string' },
      'charter-feed': { type: 'string' },
      'charter-pub': { type: 'string' },
      'bind-host': { type: 'string' },
      'webhook-port': { type: 'string' },
      'webhook-path': { type: 'string' },
      'enable-outbound-relay': { type: 'boolean', default: false },
      'outbound-path': { type: 'string' },
      'outbound-rate-limit': { type: 'string' },
      'swarm-host': { type: 'string' },
      'swarm-port': { type: 'string' },
      'api-base-url': { type: 'string' },
      'receiving-api-key-file': { type: 'string' },
      'send-api-key-file': { type: 'string' },
      'webhook-secret-file': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    allowPositionals: false
  });

  if (values.help) {
    return { help: true };
  }

  const dataDir = path.resolve(
    nonEmptyString(values['data-dir']) ||
      nonEmptyString(env.CW_MAIL_BRIDGE_DATA_DIR) ||
      DEFAULT_DATA_DIR
  );

  const domain = (
    nonEmptyString(values.domain) ||
    nonEmptyString(env.CW_MAIL_DOMAIN) ||
    DEFAULT_MAIL_DOMAIN
  ).toLowerCase();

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

  const bindHost =
    nonEmptyString(values['bind-host']) ||
    nonEmptyString(env.CW_WEBHOOK_BIND_HOST) ||
    DEFAULT_BIND_HOST;

  const webhookPort = parsePort(
    nonEmptyString(values['webhook-port']) ||
      nonEmptyString(env.CW_WEBHOOK_PORT) ||
      String(DEFAULT_WEBHOOK_PORT),
    'webhook-port'
  );

  const webhookPath =
    nonEmptyString(values['webhook-path']) ||
    nonEmptyString(env.CW_WEBHOOK_PATH) ||
    DEFAULT_WEBHOOK_PATH;
  if (!webhookPath.startsWith('/')) {
    throw new Error(`webhook-path must start with "/", got: ${webhookPath}`);
  }

  const enableOutboundRelay =
    Boolean(values['enable-outbound-relay']) || parseBooleanEnv(env.CW_ENABLE_OUTBOUND_RELAY);

  const outboundPath =
    nonEmptyString(values['outbound-path']) ||
    nonEmptyString(env.CW_OUTBOUND_PATH) ||
    DEFAULT_OUTBOUND_PATH;
  if (!outboundPath.startsWith('/')) {
    throw new Error(`outbound-path must start with "/", got: ${outboundPath}`);
  }

  const outboundRateLimitPerHour = parsePositiveInt(
    nonEmptyString(values['outbound-rate-limit']) ||
      nonEmptyString(env.CW_OUTBOUND_RATE_LIMIT_PER_HOUR) ||
      String(DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR),
    'outbound-rate-limit'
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

  const apiBaseUrl = (
    nonEmptyString(values['api-base-url']) ||
    nonEmptyString(env.CW_RESEND_API_BASE) ||
    DEFAULT_RESEND_API_BASE
  ).replace(/\/+$/, '');

  const receivingKeyFile =
    nonEmptyString(values['receiving-api-key-file']) ||
    nonEmptyString(env.CW_RESEND_RECEIVING_API_KEY_FILE);
  const receivingApiKey = receivingKeyFile
    ? readSecretFileSync(receivingKeyFile, '--receiving-api-key-file')
    : nonEmptyString(env.CW_RESEND_RECEIVING_API_KEY) || nonEmptyString(env.CW_RESEND_API_KEY);
  if (!receivingApiKey) {
    throw new Error(
      '--receiving-api-key-file or CW_RESEND_RECEIVING_API_KEY / CW_RESEND_API_KEY is required'
    );
  }

  const sendKeyFile =
    nonEmptyString(values['send-api-key-file']) ||
    nonEmptyString(env.CW_RESEND_SEND_API_KEY_FILE);
  const sendApiKey = sendKeyFile
    ? readSecretFileSync(sendKeyFile, '--send-api-key-file')
    : nonEmptyString(env.CW_RESEND_SEND_API_KEY) || receivingApiKey;

  const webhookSecretFile =
    nonEmptyString(values['webhook-secret-file']) ||
    nonEmptyString(env.CW_RESEND_WEBHOOK_SECRET_FILE);
  const webhookSecret = webhookSecretFile
    ? readSecretFileSync(webhookSecretFile, '--webhook-secret-file')
    : nonEmptyString(env.CW_RESEND_WEBHOOK_SECRET);
  if (!webhookSecret || !webhookSecret.startsWith('whsec_')) {
    throw new Error(
      '--webhook-secret-file or CW_RESEND_WEBHOOK_SECRET (starting with "whsec_") is required'
    );
  }
  decodeSvixSecret(webhookSecret);

  return {
    help: false,
    dataDir,
    domain,
    bootstrap,
    charterFeedKeyHex,
    charterPubHex,
    bindHost,
    webhookPort,
    webhookPath,
    enableOutboundRelay,
    outboundPath,
    outboundRateLimitPerHour,
    swarmHost,
    swarmPort,
    apiBaseUrl,
    receivingApiKey,
    sendApiKey,
    webhookSecret
  };
}

async function ensurePrivateDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true, mode: 0o700 });
  await fs.chmod(dirPath, 0o700);
}

async function loadOrCreateBridgeIdentity(identityPath) {
  try {
    const raw = await fs.readFile(identityPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      !HEX_64_RE.test(String(parsed.ed25519SeedHex || '')) ||
      !HEX_64_RE.test(String(parsed.ed25519Pub || ''))
    ) {
      throw new Error(`Invalid bridge identity file at ${identityPath}`);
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
    id: 'bridge:pineroot-mail',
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
 * Start the zero-plaintext Resend inbound mail webhook daemon.
 *
 * @param {object} config
 * @returns {Promise<object>}
 */
async function startMailBridgeDaemon(config = {}) {
  const dataDir = path.resolve(nonEmptyString(config.dataDir) || DEFAULT_DATA_DIR);
  const domain = (nonEmptyString(config.domain) || DEFAULT_MAIL_DOMAIN).toLowerCase();
  const bootstrap = parseBootstrapEndpoints(config.bootstrap || []);
  const charterFeedKeyHex = validateHex64(config.charterFeedKeyHex, 'charterFeedKeyHex');
  const charterPubHex = config.charterPubHex
    ? validateHex64(config.charterPubHex, 'charterPubHex')
    : null;
  const bindHost = nonEmptyString(config.bindHost) || DEFAULT_BIND_HOST;
  const webhookPort = parsePort(
    config.webhookPort !== undefined ? config.webhookPort : DEFAULT_WEBHOOK_PORT,
    'webhookPort'
  );
  const webhookPath = nonEmptyString(config.webhookPath) || DEFAULT_WEBHOOK_PATH;
  if (!webhookPath.startsWith('/')) {
    throw new Error(`webhookPath must start with "/", got: ${webhookPath}`);
  }
  const enableOutboundRelay = Boolean(config.enableOutboundRelay);
  const outboundPath = nonEmptyString(config.outboundPath) || DEFAULT_OUTBOUND_PATH;
  if (!outboundPath.startsWith('/')) {
    throw new Error(`outboundPath must start with "/", got: ${outboundPath}`);
  }
  const outboundRateLimitPerHour = parsePositiveInt(
    config.outboundRateLimitPerHour !== undefined
      ? config.outboundRateLimitPerHour
      : DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR,
    'outboundRateLimitPerHour'
  );
  const swarmHost = nonEmptyString(config.swarmHost) || null;
  const swarmPort = parsePort(
    config.swarmPort !== undefined ? config.swarmPort : 0,
    'swarmPort'
  );
  const apiBaseUrl = (
    nonEmptyString(config.apiBaseUrl) || DEFAULT_RESEND_API_BASE
  ).replace(/\/+$/, '');

  const receivingApiKey = config.receivingApiKeyFile
    ? readSecretFileSync(config.receivingApiKeyFile, 'receivingApiKeyFile')
    : nonEmptyString(config.receivingApiKey);
  if (!receivingApiKey) {
    throw new Error('receivingApiKey is required');
  }

  const sendApiKey = config.sendApiKeyFile
    ? readSecretFileSync(config.sendApiKeyFile, 'sendApiKeyFile')
    : nonEmptyString(config.sendApiKey) || receivingApiKey;

  const webhookSecret = config.webhookSecretFile
    ? readSecretFileSync(config.webhookSecretFile, 'webhookSecretFile')
    : nonEmptyString(config.webhookSecret);
  if (!webhookSecret || !webhookSecret.startsWith('whsec_')) {
    throw new Error('webhookSecret starting with "whsec_" is required');
  }
  decodeSvixSecret(webhookSecret);

  const meshDir = path.join(dataDir, 'mesh');
  await ensurePrivateDir(dataDir);
  await ensurePrivateDir(meshDir);

  const bridgeIdentity = await loadOrCreateBridgeIdentity(
    path.join(dataDir, 'bridge-identity.json')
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
    nodeId: 'pineroot-mail-bridge',
    storageDir: meshDir,
    bootstrap,
    swarmPort,
    swarmHost,
    firewalled: !(swarmPort > 0)
  });

  let httpHandle = null;
  let bridge = null;
  let syncInFlight = null;

  const performCharterSync = async ({ minBlocks = 0, timeoutMs = 6000 } = {}) => {
    const replica = await meshNode.openRemoteReplica(charterFeedKeyHex, 'charter-replica', {
      valueEncoding: 'json'
    });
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
    if (bridge) {
      bridge.charterLedger = nextLedger;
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

    bridge = new ResendMailBridge({
      meshNode,
      charterLedger,
      bridgeIdentity,
      domain,
      apiBaseUrl,
      receivingApiKey,
      sendApiKey,
      webhookSecret,
      enableOutboundRelay,
      outboundRateLimitPerHour
    });

    const originalHandleWebhook = bridge.handleWebhookPayload.bind(bridge);
    bridge.handleWebhookPayload = async (rawBody, headers, opts) => {
      await syncCharterLedger({ minBlocks: 0, timeoutMs: 1500 }).catch(() => {});
      const res = await originalHandleWebhook(rawBody, headers, opts);
      if (res && res.handled) {
        process.stdout.write(
          `${JSON.stringify({
            event: 'inbound_mail_processed',
            emailId: res.emailId,
            deliveredCount: res.deliveredCount,
            duplicate: res.duplicate
          })}\n`
        );
      }
      return res;
    };

    const originalHandleOutboundRelay = bridge.handleAuthenticatedOutboundRelay.bind(bridge);
    bridge.handleAuthenticatedOutboundRelay = async (signedRequest, opts) => {
      await syncCharterLedger({ minBlocks: 0, timeoutMs: 1500 }).catch(() => {});
      const res = await originalHandleOutboundRelay(signedRequest, opts);
      if (res && res.resendEmailId) {
        process.stdout.write(
          `${JSON.stringify({
            event: 'outbound_mail_relayed',
            envelopeId: res.envelopeId,
            resendEmailId: res.resendEmailId,
            memberId: signedRequest && signedRequest.memberId ? signedRequest.memberId : null
          })}\n`
        );
      }
      return res;
    };

    await bridge.start();
    httpHandle = await bridge.startWebhookServer({
      host: bindHost,
      port: webhookPort,
      webhookPath,
      outboundPath,
      enableOutboundRelay
    });

    const gatewayInfoPath = path.join(dataDir, 'gateway-info.json');
    const gatewayInfo = {
      domain,
      gatewayFeedKeyHex: bridge.gatewayFeedKeyHex,
      gatewayEd25519Pub: bridgeIdentity.ed25519Pub,
      webhookPath,
      outboundRelayEnabled: enableOutboundRelay,
      outboundPath: enableOutboundRelay ? outboundPath : null
    };
    await fs.writeFile(gatewayInfoPath, `${JSON.stringify(gatewayInfo, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o644
    });
    await fs.chmod(gatewayInfoPath, 0o644);

    const snap = bridge.charterLedger.snapshot();
    const activeCharterMembers = Object.values((snap && snap.members) || {}).filter(
      (m) => m && m.active === true
    ).length;

    const swarmEndpoint =
      swarmPort > 0 ? `${swarmHost || bindHost}:${swarmPort}` : null;

    let closePromise = null;
    const close = () => {
      if (!closePromise) {
        closePromise = (async () => {
          if (httpHandle && typeof httpHandle.close === 'function') {
            await httpHandle.close().catch(() => {});
          }
          await meshNode.close().catch(() => {});
        })();
      }
      return closePromise;
    };

    return {
      domain,
      webhookEndpoint: httpHandle.url,
      webhookPath,
      outboundRelayEnabled: enableOutboundRelay,
      outboundPath: enableOutboundRelay ? outboundPath : null,
      outboundEndpoint: httpHandle.outboundUrl,
      swarmEndpoint,
      gatewayFeedKeyHex: bridge.gatewayFeedKeyHex,
      gatewayEd25519Pub: bridgeIdentity.ed25519Pub,
      activeCharterMembers,
      gatewayInfoPath,
      bridge,
      meshNode,
      httpHandle,
      syncCharterLedger,
      close
    };
  } catch (err) {
    if (httpHandle && typeof httpHandle.close === 'function') {
      await httpHandle.close().catch(() => {});
    }
    await meshNode.close().catch(() => {});
    throw err;
  }
}

async function main() {
  const parsed = parseMailBridgeConfig(process.argv.slice(2), process.env);
  if (parsed.help) {
    process.stdout.write(USAGE_TEXT);
    process.exit(0);
  }

  const daemon = await startMailBridgeDaemon(parsed);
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
      event: 'mail_bridge_ready',
      domain: daemon.domain,
      webhookEndpoint: daemon.webhookEndpoint,
      webhookPath: daemon.webhookPath,
      outboundRelayEnabled: daemon.outboundRelayEnabled,
      outboundPath: daemon.outboundPath,
      outboundEndpoint: daemon.outboundEndpoint,
      swarmEndpoint: daemon.swarmEndpoint,
      gatewayFeedKeyHex: daemon.gatewayFeedKeyHex,
      gatewayEd25519Pub: daemon.gatewayEd25519Pub,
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
  startMailBridgeDaemon,
  parseMailBridgeConfig
};
