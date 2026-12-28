'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const {
  CharterLedger,
  importPortableIdentityBundle,
  publicIdentityView
} = require('../packages/charter');

const {
  parseNumericEndpoint,
  verifyContactBundle
} = require('../packages/mesh');

const { CommonwealthRuntime } = require('../packages/sdk');
const {
  CHANNELS_APP_ID,
  REQUIRED_CHANNELS_SCOPES,
  ChannelsService
} = require('../services/channels');
const {
  MAIL_APP_ID,
  REQUIRED_MAIL_SCOPES,
  EXTERNAL_GATEWAY_SCOPE,
  MailService
} = require('../services/mail');
const {
  GIT_APP_ID,
  REQUIRED_GIT_SCOPES,
  GitExchangeService
} = require('../services/git_exchange');
const {
  ResendMailBridge,
  createSignedOutboundRelayRequest,
  sendOutboundRelayRequest
} = require('../bridges/resend/resend_mail_bridge');
const {
  createSignedVpnEnrollRequest,
  createSignedVpnListRequest,
  createSignedVpnRevokeRequest,
  renderWireGuardClientConfig,
  sendVpnControlRequestOverDht,
  sendVpnControlRequestOverHttp,
  verifyVpnGatewayAnnouncement
} = require('../bridges/wireguard/wireguard_vpn_gateway');
const { encodeQrMatrix } = require('../bridges/wireguard/qr');

const DEFAULT_BOOTSTRAP = Object.freeze(['127.0.0.1:49737']);
const DEFAULT_COMMONWEALTH_NAME = 'The Pineroot Network';
const DEFAULT_LOCAL_DOMAIN = 'pineroot.net';
const DEFAULT_APP_TTL_SECONDS = 86400 * 30;
const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const SLUG_RE = /^[a-zA-Z0-9._-]+$/;

/**
 * Error thrown by MemberClientSession for configuration, lookup, or validation failures.
 */
class ClientSessionError extends Error {
  /**
   * @param {string} first Error code or message.
   * @param {string|null} [second] Optional message (or code).
   */
  constructor(first, second = null) {
    if (typeof second === 'string' && second.length > 0) {
      if (/^[A-Z][A-Z0-9_]+$/.test(first)) {
        super(second);
        this.code = first;
      } else if (/^[A-Z][A-Z0-9_]+$/.test(second)) {
        super(first);
        this.code = second;
      } else {
        super(second);
        this.code = first;
      }
    } else {
      super(String(first || 'Client session error'));
      this.code = /^[A-Z][A-Z0-9_]+$/.test(String(first || ''))
        ? first
        : 'CLIENT_SESSION_ERROR';
    }
    this.name = 'ClientSessionError';
  }
}

function sanitizeFeedSegment(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]/g, '_');
}

function normalizeFeedKeyHex(value, label = 'feedKeyHex') {
  if (typeof value !== 'string' || !HEX_64_RE.test(value.trim())) {
    throw new ClientSessionError('INVALID_FEED_KEY', `${label} must be a 64-character hex string`);
  }
  return value.trim().toLowerCase();
}

function normalizeSlug(slug, label = 'slug') {
  if (typeof slug !== 'string' || slug.trim().length === 0 || slug.includes('..') || !SLUG_RE.test(slug.trim())) {
    throw new ClientSessionError('INVALID_SLUG', `${label} must be a non-empty identifier`);
  }
  return slug.trim();
}

function dedupeHexList(list, strict = true, label = 'feedKeyHex') {
  if (!Array.isArray(list)) {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      continue;
    }
    const trimmed = item.trim();
    if (!HEX_64_RE.test(trimmed)) {
      if (strict) {
        throw new ClientSessionError('INVALID_FEED_KEY', `${label} must be a 64-character hex string`);
      }
      continue;
    }
    const lower = trimmed.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(lower);
    }
  }
  return out;
}

function appendUniqueHex(targetArray, additions, label = 'feedKeyHex') {
  const normalized = dedupeHexList(additions, true, label);
  const existing = new Set(targetArray);
  let changed = false;
  for (const hex of normalized) {
    if (!existing.has(hex)) {
      existing.add(hex);
      targetArray.push(hex);
      changed = true;
    }
  }
  return changed;
}

function normalizeEndpointArray(endpoints) {
  if (!Array.isArray(endpoints)) {
    return [];
  }
  const seen = new Set();
  const out = [];
  for (const ep of endpoints) {
    const raw =
      typeof ep === 'string'
        ? ep.trim()
        : ep && typeof ep === 'object' && ep.host && ep.port
          ? `${ep.host}:${ep.port}`
          : '';
    if (!raw) continue;
    const formatted = parseNumericEndpoint(raw).formatted;
    if (!seen.has(formatted)) {
      seen.add(formatted);
      out.push(formatted);
    }
  }
  return out;
}

function sanitizePeerRecord(peer) {
  if (!peer || typeof peer !== 'object') {
    return null;
  }
  if (
    typeof peer.id !== 'string' ||
    !peer.id.trim() ||
    typeof peer.ed25519Pub !== 'string' ||
    !HEX_64_RE.test(peer.ed25519Pub.trim()) ||
    typeof peer.x25519Pub !== 'string' ||
    !HEX_64_RE.test(peer.x25519Pub.trim())
  ) {
    return null;
  }
  return {
    id: peer.id.trim(),
    label: typeof peer.label === 'string' && peer.label.trim() ? peer.label.trim() : peer.id.trim(),
    ed25519Pub: peer.ed25519Pub.trim().toLowerCase(),
    x25519Pub: peer.x25519Pub.trim().toLowerCase()
  };
}

function normalizeRoomWriters(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) {
    return out;
  }
  for (const [slug, keys] of Object.entries(rawMap)) {
    if (!slug || slug.includes('..') || !SLUG_RE.test(slug)) {
      continue;
    }
    const cleanKeys = dedupeHexList(keys, false);
    if (cleanKeys.length > 0) {
      out[slug] = cleanKeys;
    }
  }
  return out;
}

function normalizeOptionalHttpUrl(raw, strict = false, code = 'INVALID_URL', label = 'URL') {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw !== 'string') {
    if (strict) {
      throw new ClientSessionError(code, `${label} must be a valid HTTP or HTTPS URL`);
    }
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('unsupported protocol');
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    if (strict) {
      throw new ClientSessionError(code, `${label} must be a valid HTTP or HTTPS URL`);
    }
    return null;
  }
}

function sanitizeVpnGateway(gw) {
  if (!gw || typeof gw !== 'object') {
    return null;
  }
  if (
    typeof gw.name !== 'string' ||
    !gw.name.trim() ||
    gw.name.includes('..') ||
    !SLUG_RE.test(gw.name.trim()) ||
    typeof gw.gatewayEd25519Pub !== 'string' ||
    !HEX_64_RE.test(gw.gatewayEd25519Pub.trim())
  ) {
    return null;
  }
  const feedKeyHex =
    typeof gw.feedKeyHex === 'string' && HEX_64_RE.test(gw.feedKeyHex.trim())
      ? gw.feedKeyHex.trim().toLowerCase()
      : null;
  const dnsAddresses = Array.isArray(gw.dnsAddresses)
    ? gw.dnsAddresses.map((d) => String(d || '').trim()).filter(Boolean)
    : [];
  const maxDevices =
    Number.isInteger(gw.maxDevicesPerMember) && gw.maxDevicesPerMember > 0
      ? gw.maxDevicesPerMember
      : null;

  return {
    name: gw.name.trim(),
    gatewayEd25519Pub: gw.gatewayEd25519Pub.trim().toLowerCase(),
    controlUrl: normalizeOptionalHttpUrl(gw.controlUrl, false),
    feedKeyHex,
    region: typeof gw.region === 'string' ? gw.region.trim() : '',
    wgEndpoint:
      typeof gw.wgEndpoint === 'string' && gw.wgEndpoint.trim() ? gw.wgEndpoint.trim() : null,
    gatewayWgPubBase64:
      typeof gw.gatewayWgPubBase64 === 'string' && gw.gatewayWgPubBase64.trim()
        ? gw.gatewayWgPubBase64.trim()
        : null,
    subnetCidr:
      typeof gw.subnetCidr === 'string' && gw.subnetCidr.trim() ? gw.subnetCidr.trim() : null,
    ipv6SubnetCidr:
      typeof gw.ipv6SubnetCidr === 'string' && gw.ipv6SubnetCidr.trim()
        ? gw.ipv6SubnetCidr.trim()
        : null,
    dnsAddresses,
    maxDevicesPerMember: maxDevices
  };
}

function sanitizeVpnDevice(dev) {
  if (!dev || typeof dev !== 'object') {
    return null;
  }
  if (
    typeof dev.deviceId !== 'string' ||
    !dev.deviceId.trim() ||
    typeof dev.gatewayEd25519Pub !== 'string' ||
    !HEX_64_RE.test(dev.gatewayEd25519Pub.trim())
  ) {
    return null;
  }
  const dnsAddresses = Array.isArray(dev.dnsAddresses)
    ? dev.dnsAddresses.map((d) => String(d || '').trim()).filter(Boolean)
    : [];

  return {
    deviceId: dev.deviceId.trim(),
    gatewayName:
      typeof dev.gatewayName === 'string' && dev.gatewayName.trim() ? dev.gatewayName.trim() : '',
    gatewayEd25519Pub: dev.gatewayEd25519Pub.trim().toLowerCase(),
    wgPublicKeyBase64:
      typeof dev.wgPublicKeyBase64 === 'string' && dev.wgPublicKeyBase64.trim()
        ? dev.wgPublicKeyBase64.trim()
        : null,
    assignedIpv4:
      typeof dev.assignedIpv4 === 'string' && dev.assignedIpv4.trim()
        ? dev.assignedIpv4.trim()
        : null,
    assignedIpv6:
      typeof dev.assignedIpv6 === 'string' && dev.assignedIpv6.trim()
        ? dev.assignedIpv6.trim()
        : null,
    wgEndpoint:
      typeof dev.wgEndpoint === 'string' && dev.wgEndpoint.trim() ? dev.wgEndpoint.trim() : null,
    dnsAddresses,
    configPath:
      typeof dev.configPath === 'string' && dev.configPath.trim() ? dev.configPath.trim() : null,
    issuedAt: Number.isFinite(dev.issuedAt) ? dev.issuedAt : null,
    expiresAt: Number.isFinite(dev.expiresAt) ? dev.expiresAt : null,
    revokedAt: Number.isFinite(dev.revokedAt) ? dev.revokedAt : null
  };
}

function normalizeConfig(raw) {
  const watched = raw && typeof raw.watchedFeeds === 'object' && raw.watchedFeeds ? raw.watchedFeeds : {};
  const knownPeers = Array.isArray(raw && raw.knownPeers)
    ? raw.knownPeers.map(sanitizePeerRecord).filter(Boolean)
    : [];
  const vpnGateways = Array.isArray(raw && raw.vpnGateways)
    ? raw.vpnGateways.map(sanitizeVpnGateway).filter(Boolean)
    : [];
  const vpnDevices = Array.isArray(raw && raw.vpnDevices)
    ? raw.vpnDevices.map(sanitizeVpnDevice).filter(Boolean)
    : [];

  return {
    version: 1,
    commonwealthName:
      raw && typeof raw.commonwealthName === 'string' && raw.commonwealthName.trim()
        ? raw.commonwealthName.trim()
        : DEFAULT_COMMONWEALTH_NAME,
    charterPubHex:
      raw && typeof raw.charterPubHex === 'string' && HEX_64_RE.test(raw.charterPubHex.trim())
        ? raw.charterPubHex.trim().toLowerCase()
        : null,
    charterFeedKeyHex:
      raw && typeof raw.charterFeedKeyHex === 'string' && HEX_64_RE.test(raw.charterFeedKeyHex.trim())
        ? raw.charterFeedKeyHex.trim().toLowerCase()
        : null,
    localDomain:
      raw && typeof raw.localDomain === 'string' && raw.localDomain.trim()
        ? raw.localDomain.trim().toLowerCase()
        : DEFAULT_LOCAL_DOMAIN,
    mailRelayUrl: normalizeOptionalHttpUrl(raw && raw.mailRelayUrl, false),
    bootstrapEndpoints: normalizeEndpointArray(raw && raw.bootstrapEndpoints),
    knownPeers,
    trustedGatewayEd25519Pubs: dedupeHexList(raw && raw.trustedGatewayEd25519Pubs, false),
    vpnGateways,
    vpnDevices,
    watchedFeeds: {
      mailOutboxes: dedupeHexList(watched.mailOutboxes, false),
      channelKeyOutboxes: dedupeHexList(watched.channelKeyOutboxes, false),
      gatewayFeeds: dedupeHexList(watched.gatewayFeeds, false),
      vpnGatewayFeeds: dedupeHexList(watched.vpnGatewayFeeds, false),
      roomWriters: normalizeRoomWriters(watched.roomWriters),
      gitFeeds: dedupeHexList(watched.gitFeeds, false)
    }
  };
}

async function readJsonIfExists(filePath) {
  let raw;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return null;
    }
    throw new ClientSessionError('FILE_READ_ERROR', `Failed to read ${filePath}: ${err.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new ClientSessionError('INVALID_JSON', `Invalid JSON in ${filePath}: ${err.message}`);
  }
}

async function readJsonRequired(filePath, label) {
  let raw;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    throw new ClientSessionError('FILE_NOT_FOUND', `Failed to read ${label}: ${err.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new ClientSessionError('INVALID_JSON', `Invalid JSON in ${label}: ${err.message}`);
  }
}

async function writeJsonSecure(filePath, data, mode = 0o600) {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode });
  await fs.chmod(filePath, mode);
}

/**
 * Persistent member session engine for Pineroot peer-to-peer rooms, mail, and git bundles.
 */
class MemberClientSession {
  constructor({
    memberDir,
    identity,
    config,
    runtime,
    channelsCtx,
    mailCtx,
    gitCtx,
    channels,
    mail,
    git,
    resendBridge = null,
    resendFromAddress = null,
    mailRelayUrl = null,
    fetchImpl = globalThis.fetch
  }) {
    this.memberDir = memberDir;
    this.configPath = path.join(memberDir, 'client-config.json');
    this.identity = identity;
    this.config = config;
    this.localDomain = config.localDomain || DEFAULT_LOCAL_DOMAIN;
    this.runtime = runtime;
    this.channelsCtx = channelsCtx;
    this.mailCtx = mailCtx;
    this.gitCtx = gitCtx;
    this.channels = channels;
    this.mail = mail;
    this.git = git;
    this.resendBridge = resendBridge;
    this.resendFromAddress = resendFromAddress;
    this.mailRelayUrl = mailRelayUrl || config.mailRelayUrl || null;
    this.fetchImpl = fetchImpl;
    this._closed = false;
  }

  /**
   * Open a persistent member session from a member directory and passphrase.
   *
   * @param {object} options
   * @returns {Promise<MemberClientSession>}
   */
  static async open(options = {}) {
    if (!options || typeof options !== 'object') {
      throw new ClientSessionError('INVALID_OPTIONS', 'Session options object is required');
    }
    if (typeof options.memberDir !== 'string' || options.memberDir.trim().length === 0) {
      throw new ClientSessionError('INVALID_MEMBER_DIR', 'memberDir is required');
    }
    if (typeof options.passphrase !== 'string' || options.passphrase.length === 0) {
      throw new ClientSessionError('MISSING_PASSPHRASE', 'passphrase is required');
    }

    const memberDir = path.resolve(options.memberDir);
    const identityPath = path.join(memberDir, 'identity.encrypted.json');
    const encryptedBundle = await readJsonRequired(identityPath, 'identity.encrypted.json');

    let identity;
    try {
      identity = importPortableIdentityBundle(encryptedBundle, options.passphrase);
    } catch (err) {
      throw new ClientSessionError('DECRYPTION_FAILED', `Failed to unlock member identity: ${err.message}`);
    }

    const configPath = path.join(memberDir, 'client-config.json');
    const existingRaw = await readJsonIfExists(configPath);
    const config = normalizeConfig(existingRaw);

    if (typeof options.contactBundlePath === 'string' && options.contactBundlePath.trim().length > 0) {
      const bundlePath = path.resolve(options.contactBundlePath);
      const rawBundle = await readJsonRequired(bundlePath, 'contact-bundle');
      const verified = verifyContactBundle(rawBundle);
      config.charterPubHex = verified.charterPubHex;
      if (verified.commonwealthId) {
        config.commonwealthName = verified.commonwealthId;
      }
      if (Array.isArray(verified.bootstrapEndpoints) && verified.bootstrapEndpoints.length > 0) {
        config.bootstrapEndpoints = normalizeEndpointArray(verified.bootstrapEndpoints);
      }
    }

    if (Array.isArray(options.bootstrap) && options.bootstrap.length > 0) {
      config.bootstrapEndpoints = normalizeEndpointArray(options.bootstrap);
    }

    if (typeof options.charterFeedKeyHex === 'string' && options.charterFeedKeyHex.trim().length > 0) {
      config.charterFeedKeyHex = normalizeFeedKeyHex(options.charterFeedKeyHex, 'charterFeedKeyHex');
    }

    if (typeof options.localDomain === 'string' && options.localDomain.trim().length > 0) {
      config.localDomain = options.localDomain.trim().toLowerCase();
    }

    if (typeof options.mailRelayUrl === 'string' && options.mailRelayUrl.trim().length > 0) {
      config.mailRelayUrl = normalizeOptionalHttpUrl(
        options.mailRelayUrl,
        true,
        'INVALID_MAIL_RELAY_URL',
        'mailRelayUrl'
      );
    }

    if (Array.isArray(options.gatewayFeedKeys) && options.gatewayFeedKeys.length > 0) {
      appendUniqueHex(config.watchedFeeds.gatewayFeeds, options.gatewayFeedKeys, 'gatewayFeedKeys');
    }

    if (
      Array.isArray(options.trustedGatewayEd25519Pubs) &&
      options.trustedGatewayEd25519Pubs.length > 0
    ) {
      appendUniqueHex(
        config.trustedGatewayEd25519Pubs,
        options.trustedGatewayEd25519Pubs,
        'trustedGatewayEd25519Pubs'
      );
    }

    if (config.bootstrapEndpoints.length === 0) {
      const localBundle = await readJsonIfExists(path.join(memberDir, 'contact-bundle.json'));
      if (localBundle) {
        const verified = verifyContactBundle(localBundle);
        if (Array.isArray(verified.bootstrapEndpoints) && verified.bootstrapEndpoints.length > 0) {
          config.bootstrapEndpoints = normalizeEndpointArray(verified.bootstrapEndpoints);
        }
        if (!config.charterPubHex) {
          config.charterPubHex = verified.charterPubHex;
        }
        if (verified.commonwealthId && config.commonwealthName === DEFAULT_COMMONWEALTH_NAME) {
          config.commonwealthName = verified.commonwealthId;
        }
      }
    }

    if (config.bootstrapEndpoints.length === 0) {
      const meshBootstrap = await readJsonIfExists(path.join(memberDir, 'mesh', 'bootstrap-config.json'));
      if (meshBootstrap && Array.isArray(meshBootstrap.bootstrap)) {
        config.bootstrapEndpoints = normalizeEndpointArray(meshBootstrap.bootstrap);
      }
    }

    if (config.bootstrapEndpoints.length === 0) {
      config.bootstrapEndpoints = [...DEFAULT_BOOTSTRAP];
    }

    let charterLedger = new CharterLedger();
    const charterCachePath = path.join(memberDir, 'charter-cache.json');
    if (typeof options.ledgerPath === 'string' && options.ledgerPath.trim().length > 0) {
      const ledgerFile = await readJsonRequired(path.resolve(options.ledgerPath), 'charter-ledger.json');
      if (!ledgerFile || !Array.isArray(ledgerFile.entries)) {
        throw new ClientSessionError('INVALID_LEDGER', 'charter-ledger.json missing entries array');
      }
      charterLedger = CharterLedger.fromEntries(ledgerFile.entries);
      await writeJsonSecure(charterCachePath, { version: 1, entries: ledgerFile.entries }, 0o600);
    } else {
      const cached = await readJsonIfExists(charterCachePath);
      if (cached && Array.isArray(cached.entries)) {
        charterLedger = CharterLedger.fromEntries(cached.entries);
      }
    }

    if (charterLedger._initialized) {
      if (!config.charterPubHex && charterLedger._charterPub) {
        config.charterPubHex = charterLedger._charterPub;
      }
      if (config.commonwealthName === DEFAULT_COMMONWEALTH_NAME && charterLedger._commonwealthName) {
        config.commonwealthName = charterLedger._commonwealthName;
      }
    }

    await writeJsonSecure(configPath, config, 0o600);

    const runtime = new CommonwealthRuntime({
      nodeId: `member-${identity.id.slice(0, 12)}`,
      storageDir: path.join(memberDir, 'mesh'),
      bootstrap: config.bootstrapEndpoints,
      meshNode: options.meshNode || null,
      charterLedger
    });

    await runtime.start();

    try {
      const feedsDir = path.join(runtime.storageDir, 'feeds');
      let feedEntries = [];
      try {
        feedEntries = await fs.readdir(feedsDir, { withFileTypes: true });
      } catch (err) {
        if (!err || err.code !== 'ENOENT') {
          throw err;
        }
      }
      for (const entry of feedEntries) {
        if (entry.isDirectory() && (entry.name.startsWith('pub-') || entry.name.startsWith('comm-'))) {
          await runtime._meshNode.openLocalFeed(entry.name, { valueEncoding: 'json' });
        }
      }

      const defaultCommAlias = `comm-${sanitizeFeedSegment(identity.id)}`;
      if (!runtime._meshNode.localFeeds.has(defaultCommAlias)) {
        await runtime._meshNode.openLocalFeed(defaultCommAlias, { valueEncoding: 'json' });
      }

      runtime.registerLocalMember(identity);
      for (const peer of config.knownPeers) {
        if (peer.id !== identity.id) {
          runtime.registerKnownMember({ ...peer, devices: [] });
        }
      }

      const registerCharterMembers = () => {
        if (!runtime.charterLedger._initialized) return;
        for (const [id, m] of runtime.charterLedger._members.entries()) {
          if (m.active && m.ed25519Pub && m.x25519Pub && id !== identity.id) {
            runtime.registerKnownMember({
              id,
              label: m.label || id,
              ed25519Pub: m.ed25519Pub,
              x25519Pub: m.x25519Pub,
              devices: []
            });
          }
        }
      };

      registerCharterMembers();

      if (config.charterFeedKeyHex) {
        await runtime.syncCharterFromFeed(config.charterFeedKeyHex, { minBlocks: 0, timeoutMs: 2500 }).catch(() => null);
        registerCharterMembers();
      }

      runtime.authorizeApp({
        memberId: identity.id,
        appId: CHANNELS_APP_ID,
        scopes: [...REQUIRED_CHANNELS_SCOPES, 'event:subscribe', 'federation:read'],
        approvedByUser: true,
        ttlSeconds: DEFAULT_APP_TTL_SECONDS
      });
      const channelsCtx = runtime.getAppContext(identity.id, CHANNELS_APP_ID);
      const channels = new ChannelsService(channelsCtx);

      runtime.authorizeApp({
        memberId: identity.id,
        appId: MAIL_APP_ID,
        scopes: [...REQUIRED_MAIL_SCOPES, EXTERNAL_GATEWAY_SCOPE, 'event:subscribe'],
        approvedByUser: true,
        ttlSeconds: DEFAULT_APP_TTL_SECONDS
      });
      const mailCtx = runtime.getAppContext(identity.id, MAIL_APP_ID);
      const mail = new MailService(mailCtx);

      runtime.authorizeApp({
        memberId: identity.id,
        appId: GIT_APP_ID,
        scopes: [...REQUIRED_GIT_SCOPES, 'storage:read:cw_git_exchange', 'storage:write:cw_git_exchange'],
        approvedByUser: true,
        ttlSeconds: DEFAULT_APP_TTL_SECONDS
      });
      const gitCtx = runtime.getAppContext(identity.id, GIT_APP_ID);
      const git = new GitExchangeService(gitCtx);

      let resendBridge = null;
      let resendFromAddress = null;
      if (options.resendBridge) {
        if (
          typeof options.resendBridge.sendOutboundMail === 'function' ||
          typeof options.resendBridge.sendOutboundEnvelope === 'function'
        ) {
          resendBridge = options.resendBridge;
          resendFromAddress =
            options.resendBridge.fromAddress || `${identity.label}@${config.localDomain}`;
        } else if (typeof options.resendBridge === 'object' && options.resendBridge.apiKey) {
          resendBridge = new ResendMailBridge({
            meshNode: runtime._meshNode,
            charterLedger: runtime.charterLedger,
            domain: config.localDomain,
            sendApiKey: options.resendBridge.apiKey
          });
          resendFromAddress =
            options.resendBridge.fromAddress || `${identity.label}@${config.localDomain}`;
        }
      }

      return new MemberClientSession({
        memberDir,
        identity,
        config,
        runtime,
        channelsCtx,
        mailCtx,
        gitCtx,
        channels,
        mail,
        git,
        resendBridge,
        resendFromAddress,
        mailRelayUrl: config.mailRelayUrl || null,
        fetchImpl: options.fetchImpl || globalThis.fetch
      });
    } catch (err) {
      await runtime.close().catch(() => {});
      throw err;
    }
  }

  async _saveConfig() {
    await writeJsonSecure(this.configPath, this.config, 0o600);
  }

  _registerActiveCharterMembers() {
    if (!this.runtime.charterLedger._initialized) return;
    for (const [id, m] of this.runtime.charterLedger._members.entries()) {
      if (m.active && m.ed25519Pub && m.x25519Pub && id !== this.identity.id) {
        this.runtime.registerKnownMember({
          id,
          label: m.label || id,
          ed25519Pub: m.ed25519Pub,
          x25519Pub: m.x25519Pub,
          devices: []
        });
      }
    }
  }

  /**
   * Inspect local outbox and published Hypercore feed keys.
   */
  getLocalOutboxFeedKeys() {
    const safeId = sanitizeFeedSegment(this.identity.id);
    const channelsAlias = `comm-${safeId}-cw_channels`;
    const mailAlias = `comm-${safeId}-cw_mail`;
    const sharedCommAlias = `comm-${safeId}`;

    let channelsOutboxFeedKeyHex = null;
    let mailOutboxFeedKeyHex = null;
    let sharedCommFeedKeyHex = null;
    const publishedFeeds = {};

    for (const [alias, core] of this.runtime._meshNode.localFeeds.entries()) {
      if (!core || !core.key) continue;
      const keyHex = core.key.toString('hex');
      if (alias === channelsAlias) {
        channelsOutboxFeedKeyHex = keyHex;
      } else if (alias === mailAlias) {
        mailOutboxFeedKeyHex = keyHex;
      } else if (alias === sharedCommAlias) {
        sharedCommFeedKeyHex = keyHex;
      } else if (alias.startsWith('pub-')) {
        publishedFeeds[alias] = keyHex;
      }
    }

    if (!channelsOutboxFeedKeyHex && sharedCommFeedKeyHex) {
      channelsOutboxFeedKeyHex = sharedCommFeedKeyHex;
    }
    if (!mailOutboxFeedKeyHex && sharedCommFeedKeyHex) {
      mailOutboxFeedKeyHex = sharedCommFeedKeyHex;
    }

    return {
      channelsOutboxFeedKeyHex,
      mailOutboxFeedKeyHex,
      publishedFeeds
    };
  }

  /**
   * List known members (self, configured peers, and active charter members), deduplicated by ID.
   */
  listMembers() {
    const byId = new Map();

    const selfView = publicIdentityView(this.identity);
    byId.set(selfView.id, {
      id: selfView.id,
      label: selfView.label,
      ed25519Pub: selfView.ed25519Pub,
      x25519Pub: selfView.x25519Pub,
      isSelf: true
    });

    if (this.runtime.charterLedger._initialized) {
      for (const [id, m] of this.runtime.charterLedger._members.entries()) {
        if (m.active && m.ed25519Pub && m.x25519Pub && !byId.has(id)) {
          byId.set(id, {
            id,
            label: m.label || id,
            ed25519Pub: m.ed25519Pub,
            x25519Pub: m.x25519Pub,
            isSelf: id === this.identity.id
          });
        }
      }
    }

    for (const peer of this.config.knownPeers) {
      if (!byId.has(peer.id)) {
        byId.set(peer.id, {
          id: peer.id,
          label: peer.label || peer.id,
          ed25519Pub: peer.ed25519Pub,
          x25519Pub: peer.x25519Pub,
          isSelf: peer.id === this.identity.id
        });
      }
    }

    return [...byId.values()].sort((a, b) => {
      const labelCmp = String(a.label).localeCompare(String(b.label));
      return labelCmp !== 0 ? labelCmp : String(a.id).localeCompare(String(b.id));
    });
  }

  _memberLabelMap() {
    const map = new Map();
    for (const m of this.listMembers()) {
      map.set(m.id, m.label || m.id);
    }
    return map;
  }

  /**
   * Return a deep copy of watched feeds configuration.
   */
  getWatchedFeeds() {
    return JSON.parse(JSON.stringify(this.config.watchedFeeds));
  }

  /**
   * Return member identity, mesh, outbox feed, and peer status summary.
   */
  getStatus() {
    const relayUrl = this.mailRelayUrl || this.config.mailRelayUrl || null;
    return {
      member: {
        id: this.identity.id,
        label: this.identity.label,
        ed25519Pub: this.identity.ed25519Pub,
        x25519Pub: this.identity.x25519Pub
      },
      memberDir: this.memberDir,
      commonwealthName: this.config.commonwealthName || DEFAULT_COMMONWEALTH_NAME,
      charterPubHex: this.runtime.charterLedger._charterPub || this.config.charterPubHex || null,
      charterFeedKeyHex: this.config.charterFeedKeyHex || null,
      localDomain: this.localDomain,
      mailRelayUrl: relayUrl,
      bootstrapEndpoints: [...this.config.bootstrapEndpoints],
      activePeerConnections: this.runtime._meshNode.activeSockets.size,
      outboxFeeds: this.getLocalOutboxFeedKeys(),
      knownMembers: this.listMembers(),
      watchedFeeds: this.getWatchedFeeds(),
      vpnGateways: this.config.vpnGateways.length,
      vpnDevices: this.config.vpnDevices.length,
      outboundGatewayConfigured: Boolean((this.resendBridge && this.resendFromAddress) || relayUrl),
      outboundFromAddress: this.resendFromAddress || null
    };
  }

  /**
   * Add or update a known peer and optionally watch their outbox feeds.
   */
  async addKnownPeer({
    id,
    label = null,
    ed25519Pub,
    x25519Pub,
    mailOutboxFeedKey = null,
    channelsOutboxFeedKey = null
  }) {
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new ClientSessionError('INVALID_PEER', 'Peer id is required');
    }
    const cleanId = id.trim();
    const cleanEd = normalizeFeedKeyHex(ed25519Pub, 'ed25519Pub');
    const cleanX = normalizeFeedKeyHex(x25519Pub, 'x25519Pub');
    const cleanLabel = typeof label === 'string' && label.trim().length > 0 ? label.trim() : cleanId;

    const peerRecord = {
      id: cleanId,
      label: cleanLabel,
      ed25519Pub: cleanEd,
      x25519Pub: cleanX
    };

    this.runtime.registerKnownMember({
      ...peerRecord,
      devices: []
    });

    const idx = this.config.knownPeers.findIndex((p) => p.id === cleanId);
    if (idx >= 0) {
      this.config.knownPeers[idx] = peerRecord;
    } else {
      this.config.knownPeers.push(peerRecord);
    }

    let normalizedMailFeed = null;
    if (mailOutboxFeedKey) {
      normalizedMailFeed = normalizeFeedKeyHex(mailOutboxFeedKey, 'mailOutboxFeedKey');
      appendUniqueHex(this.config.watchedFeeds.mailOutboxes, [normalizedMailFeed], 'mailOutboxFeedKey');
    }

    let normalizedChannelsFeed = null;
    if (channelsOutboxFeedKey) {
      normalizedChannelsFeed = normalizeFeedKeyHex(channelsOutboxFeedKey, 'channelsOutboxFeedKey');
      appendUniqueHex(
        this.config.watchedFeeds.channelKeyOutboxes,
        [normalizedChannelsFeed],
        'channelsOutboxFeedKey'
      );
    }

    await this._saveConfig();
    return {
      ...peerRecord,
      mailOutboxFeedKey: normalizedMailFeed,
      channelsOutboxFeedKey: normalizedChannelsFeed
    };
  }

  /**
   * Sync charter ledger, room epoch keys, and encrypted mail from the mesh.
   */
  async syncNetwork({
    charterFeedKeyHex = null,
    senderFeedKeys = [],
    gatewayFeedKeys = [],
    minBlocks = 0
  } = {}) {
    if (charterFeedKeyHex) {
      this.config.charterFeedKeyHex = normalizeFeedKeyHex(charterFeedKeyHex, 'charterFeedKeyHex');
      await this._saveConfig();
    }
    if (this.config.charterFeedKeyHex) {
      await this.runtime.syncCharterFromFeed(this.config.charterFeedKeyHex, {
        minBlocks,
        timeoutMs: 5000
      });
      this._registerActiveCharterMembers();
    }

    const roomSync = await this.syncRoomKeys({ senderFeedKeys, minBlocks });
    const mailSync = await this.syncMail({ senderFeedKeys, gatewayFeedKeys, minBlocks });

    return {
      charterSynced: Boolean(this.config.charterFeedKeyHex),
      channelKeysSynced: roomSync.syncedCount,
      inboxCount: mailSync.inbox.length
    };
  }

  /**
   * List locally stored private and public-archive rooms.
   */
  async listRooms() {
    const keys = await this.channelsCtx.storage.listKeys();
    const safeId = sanitizeFeedSegment(this.identity.id);
    const rooms = [];

    for (const key of keys) {
      if (!key.startsWith('channel/')) continue;
      const ch = await this.channelsCtx.storage.get(key);
      if (!ch || !ch.slug) continue;

      const privCore = this.runtime._meshNode.localFeeds.get(
        `pub-${safeId}-${CHANNELS_APP_ID}-chan-priv-${ch.slug}`
      );
      const pubCore =
        this.runtime._meshNode.localFeeds.get(`pub-${safeId}-${CHANNELS_APP_ID}-chan-pub-${ch.slug}`) ||
        this.runtime._meshNode.localFeeds.get(`chan-pub-${ch.slug}`);
      const localCore = ch.visibility === 'private' ? privCore : pubCore;

      rooms.push({
        ...ch,
        feedKeyHex: localCore && localCore.key ? localCore.key.toString('hex') : null,
        watchedWriterFeedKeys: [...(this.config.watchedFeeds.roomWriters[ch.slug] || [])]
      });
    }

    rooms.sort((a, b) => String(a.slug).localeCompare(String(b.slug)));
    return rooms;
  }

  /**
   * Create a private encrypted room (default) or explicit public-archive room.
   */
  async createRoom({
    slug,
    title = null,
    memberIds = [],
    publicArchiveOptIn = false,
    urbitBridgeOptIn = false
  }) {
    const cleanSlug = normalizeSlug(slug);
    const members = this.listMembers();
    const resolvedIds = (Array.isArray(memberIds) ? memberIds : []).map((rawItem) => {
      const token = String(rawItem || '').trim();
      if (!token) return token;
      const byId = members.find((m) => m.id === token);
      if (byId) return byId.id;
      const lower = token.toLowerCase();
      const byLabel = members.filter((m) => String(m.label || '').toLowerCase() === lower);
      if (byLabel.length === 1) return byLabel[0].id;
      return token;
    });

    const created = await this.channels.createChannel({
      slug: cleanSlug,
      title: title || cleanSlug,
      memberIds: resolvedIds,
      publicArchiveOptIn: Boolean(publicArchiveOptIn),
      urbitBridgeOptIn: Boolean(urbitBridgeOptIn)
    });

    return {
      ...created,
      outboxFeeds: this.getLocalOutboxFeedKeys()
    };
  }

  /**
   * Watch an additional writer feed for a room and persist it in client-config.json.
   */
  async watchRoomFeed({ slug, feedKeyHex }) {
    const cleanSlug = normalizeSlug(slug);
    const normalizedKey = normalizeFeedKeyHex(feedKeyHex, 'feedKeyHex');
    if (!Array.isArray(this.config.watchedFeeds.roomWriters[cleanSlug])) {
      this.config.watchedFeeds.roomWriters[cleanSlug] = [];
    }
    const changed = appendUniqueHex(
      this.config.watchedFeeds.roomWriters[cleanSlug],
      [normalizedKey],
      'feedKeyHex'
    );
    if (changed) {
      await this._saveConfig();
    }
    return {
      slug: cleanSlug,
      watchedWriterFeedKeys: [...this.config.watchedFeeds.roomWriters[cleanSlug]]
    };
  }

  /**
   * Sync encrypted private room epoch keys from peers.
   */
  async syncRoomKeys({ senderFeedKeys = [], minBlocks = 0 } = {}) {
    const passedKeys = dedupeHexList(senderFeedKeys, true, 'senderFeedKeys');
    if (passedKeys.length > 0) {
      const changed = appendUniqueHex(
        this.config.watchedFeeds.channelKeyOutboxes,
        passedKeys,
        'senderFeedKeys'
      );
      if (changed) {
        await this._saveConfig();
      }
    }

    const combined = dedupeHexList(
      [
        ...passedKeys,
        ...(this.config.watchedFeeds.channelKeyOutboxes || []),
        ...(this.config.watchedFeeds.mailOutboxes || [])
      ],
      false
    );

    const res = await this.channels.syncChannelKeys({
      senderFeedKeys: combined,
      minBlocks
    });

    return {
      syncedCount: res.syncedCount,
      synced: res.synced
    };
  }

  /**
   * Post an encrypted message to a private room or a signed post to a public-archive room.
   */
  async postRoomMessage({ slug, text, acknowledgePublicArchive = false }) {
    const cleanSlug = normalizeSlug(slug);
    const channel = await this.channelsCtx.storage.get(`channel/${cleanSlug}`);
    if (!channel) {
      throw new ClientSessionError('CHANNEL_NOT_FOUND', `Room "${cleanSlug}" not found`);
    }

    let res;
    if (channel.visibility === 'private') {
      res = await this.channels.postPrivateMessage({ slug: cleanSlug, text });
    } else {
      res = await this.channels.postPublicArchiveMessage({
        slug: cleanSlug,
        text,
        acknowledgePublicArchive: Boolean(acknowledgePublicArchive)
      });
    }

    return {
      ...res,
      visibility: channel.visibility
    };
  }

  /**
   * Read and decrypt room messages from local storage and watched/explicit writer feeds.
   */
  async readRoomMessages({ slug, writerFeedKeys = [] } = {}) {
    const cleanSlug = normalizeSlug(slug);
    const channel = await this.channelsCtx.storage.get(`channel/${cleanSlug}`);
    const passedWriters = dedupeHexList(writerFeedKeys, true, 'writerFeedKeys');

    if (passedWriters.length > 0) {
      if (!Array.isArray(this.config.watchedFeeds.roomWriters[cleanSlug])) {
        this.config.watchedFeeds.roomWriters[cleanSlug] = [];
      }
      const changed = appendUniqueHex(
        this.config.watchedFeeds.roomWriters[cleanSlug],
        passedWriters,
        'writerFeedKeys'
      );
      if (changed) {
        await this._saveConfig();
      }
    }

    const combinedWriters = dedupeHexList(
      [...(this.config.watchedFeeds.roomWriters[cleanSlug] || []), ...passedWriters],
      false
    );

    if (!channel && combinedWriters.length === 0) {
      throw new ClientSessionError('CHANNEL_NOT_FOUND', `Room "${cleanSlug}" not found`);
    }

    let rawMessages;
    if (channel && channel.visibility === 'private') {
      rawMessages = await this.channels.readPrivateChannel({
        slug: cleanSlug,
        writerFeedKeys: combinedWriters
      });
    } else {
      const exported = await this.channels.exportPublicKnowledgeArchive({
        slug: cleanSlug,
        writerFeedKeys: combinedWriters
      });
      rawMessages = exported.entries || [];
    }

    const labelMap = this._memberLabelMap();
    const messages = rawMessages.map((msg) => ({
      ...msg,
      authorLabel: labelMap.get(msg.authorId) || msg.authorId
    }));

    return {
      room: channel || { slug: cleanSlug, visibility: 'public-archive' },
      messages
    };
  }

  /**
   * Resolve a member recipient by exact member ID or unique case-insensitive label.
   */
  resolveMemberRecipient(to) {
    if (typeof to !== 'string' || to.trim().length === 0) {
      throw new ClientSessionError('RECIPIENT_NOT_FOUND', 'Recipient identifier is required');
    }
    const needle = to.trim();
    const members = this.listMembers();

    const exactId = members.find((m) => m.id === needle);
    if (exactId) {
      return exactId;
    }

    const lower = needle.toLowerCase();
    const labelMatches = members.filter((m) => String(m.label || '').toLowerCase() === lower);
    if (labelMatches.length === 1) {
      return labelMatches[0];
    }
    if (labelMatches.length > 1) {
      throw new ClientSessionError(
        'RECIPIENT_NOT_FOUND',
        `Ambiguous recipient label "${needle}"; specify member ID instead`
      );
    }

    throw new ClientSessionError('RECIPIENT_NOT_FOUND', `Unknown member recipient "${needle}"`);
  }

  /**
   * Send internal [INTERNAL-E2EE] mail to a member or external gateway mail with explicit consent.
   */
  async sendMail({
    to,
    subject = '',
    body = '',
    threadId = null,
    acknowledgeUnencryptedGateway = false
  }) {
    if (typeof to !== 'string' || to.trim().length === 0) {
      throw new ClientSessionError('RECIPIENT_NOT_FOUND', 'Recipient "to" is required');
    }
    const target = to.trim();

    if (target.includes('@')) {
      const env = await this.mail.prepareExternalGatewayEnvelope({
        toExternalAddress: target,
        subject,
        body,
        localDomain: this.localDomain,
        acknowledgeUnencryptedGateway: Boolean(acknowledgeUnencryptedGateway)
      });

      const delivery = { status: 'queued', providerId: null };
      const relayUrl = this.mailRelayUrl || this.config.mailRelayUrl || null;
      if (this.resendBridge && this.resendFromAddress) {
        if (typeof this.resendBridge.sendOutboundMail === 'function') {
          const sent = await this.resendBridge.sendOutboundMail({
            from: this.resendFromAddress,
            to: env.toExternalAddress,
            subject: env.subject,
            text: env.body
          });
          delivery.status = 'sent';
          delivery.providerId = (sent && (sent.id || sent.resendEmailId)) || null;
        } else if (typeof this.resendBridge.sendOutboundEnvelope === 'function') {
          const fromHandle = String(this.resendFromAddress).split('@')[0] || this.identity.label;
          const sent = await this.resendBridge.sendOutboundEnvelope({
            preparedEnvelope: env,
            fromHandle,
            fromDisplayName: this.identity.label
          });
          delivery.status = 'sent';
          delivery.providerId = (sent && (sent.resendEmailId || sent.id)) || null;
        }
      } else if (relayUrl) {
        const signedRequest = createSignedOutboundRelayRequest({
          identity: this.identity,
          domain: this.localDomain,
          envelope: env,
          fromDisplayName: this.identity.label
        });
        const relayed = await sendOutboundRelayRequest({
          relayUrl,
          signedRequest,
          fetchImpl: this.fetchImpl
        });
        delivery.status = 'sent';
        delivery.providerId = (relayed && relayed.resendEmailId) || null;
      }

      await this.mailCtx.storage.put(`sent/${env.envelopeId}`, {
        messageId: env.envelopeId,
        threadId: threadId || env.envelopeId,
        toExternalAddress: env.toExternalAddress,
        subject: env.subject,
        body: env.body,
        sentAtMs: Date.now(),
        confidentialityIndicator: env.confidentialityIndicator,
        deliveryStatus: delivery.status,
        providerId: delivery.providerId
      });

      return {
        messageId: env.envelopeId,
        toExternalAddress: env.toExternalAddress,
        confidentialityIndicator: env.confidentialityIndicator,
        deliveryStatus: delivery.status,
        providerId: delivery.providerId
      };
    }

    const recipient = this.resolveMemberRecipient(target);
    const res = await this.mail.sendInternalMail({
      toMemberId: recipient.id,
      subject,
      body,
      threadId
    });

    return {
      ...res,
      toMemberId: recipient.id,
      toLabel: recipient.label,
      outboxFeedKeyHex: res.feedKeyHex
    };
  }

  /**
   * Sync encrypted internal mail and optional external gateway mail feeds.
   */
  async syncMail({
    senderFeedKeys = [],
    gatewayFeedKeys = [],
    trustedGatewayEd25519Pubs = null,
    minBlocks = 0
  } = {}) {
    const passedSenders = dedupeHexList(senderFeedKeys, true, 'senderFeedKeys');
    const passedGateways = dedupeHexList(gatewayFeedKeys, true, 'gatewayFeedKeys');

    let changed = false;
    if (passedSenders.length > 0) {
      changed = appendUniqueHex(this.config.watchedFeeds.mailOutboxes, passedSenders, 'senderFeedKeys') || changed;
    }
    if (passedGateways.length > 0) {
      changed = appendUniqueHex(this.config.watchedFeeds.gatewayFeeds, passedGateways, 'gatewayFeedKeys') || changed;
    }
    if (changed) {
      await this._saveConfig();
    }

    const combinedMail = dedupeHexList(
      [...(this.config.watchedFeeds.mailOutboxes || []), ...passedSenders],
      false
    );
    const combinedGateway = dedupeHexList(
      [...(this.config.watchedFeeds.gatewayFeeds || []), ...passedGateways],
      false
    );

    await this.mail.syncInbox({
      senderFeedKeys: combinedMail,
      minBlocks
    });

    if (combinedGateway.length > 0) {
      const effectiveTrustedGatewayPubs =
        trustedGatewayEd25519Pubs !== null && trustedGatewayEd25519Pubs !== undefined
          ? trustedGatewayEd25519Pubs
          : Array.isArray(this.config.trustedGatewayEd25519Pubs) &&
              this.config.trustedGatewayEd25519Pubs.length > 0
            ? this.config.trustedGatewayEd25519Pubs
            : null;
      await this.mail.syncExternalGatewayInbox({
        gatewayFeedKeys: combinedGateway,
        trustedGatewayEd25519Pubs: effectiveTrustedGatewayPubs,
        minBlocks
      });
    }

    return {
      inbox: await this.listInboxMail()
    };
  }

  /**
   * List decrypted inbox messages sorted chronologically.
   */
  async listInboxMail() {
    const keys = await this.mailCtx.storage.listKeys();
    const labelMap = this._memberLabelMap();
    const inbox = [];

    for (const key of keys) {
      if (!key.startsWith('inbox/')) continue;
      const item = await this.mailCtx.storage.get(key);
      if (!item) continue;
      inbox.push({
        ...item,
        senderLabel: item.externalFrom || labelMap.get(item.senderId) || item.senderId,
        toLabel: labelMap.get(item.recipientId) || item.recipientId
      });
    }

    inbox.sort(
      (a, b) =>
        (a.sentAtMs - b.sentAtMs) ||
        String(a.messageId).localeCompare(String(b.messageId))
    );
    return inbox;
  }

  /**
   * List sent mail records sorted chronologically.
   */
  async listSentMail() {
    const keys = await this.mailCtx.storage.listKeys();
    const labelMap = this._memberLabelMap();
    const sent = [];

    for (const key of keys) {
      if (!key.startsWith('sent/')) continue;
      const item = await this.mailCtx.storage.get(key);
      if (!item) continue;
      sent.push({
        ...item,
        senderLabel: this.identity.label,
        toLabel: item.toExternalAddress || labelMap.get(item.toMemberId) || item.toMemberId
      });
    }

    sent.sort(
      (a, b) =>
        (a.sentAtMs - b.sentAtMs) ||
        String(a.messageId).localeCompare(String(b.messageId))
    );
    return sent;
  }

  /**
   * List mail boxes ('all', 'inbox', or 'sent').
   */
  async listMail({ box = 'all' } = {}) {
    if (box === 'inbox') {
      return { inbox: await this.listInboxMail() };
    }
    if (box === 'sent') {
      return { sent: await this.listSentMail() };
    }
    return {
      inbox: await this.listInboxMail(),
      sent: await this.listSentMail()
    };
  }

  /**
   * Package and publish a local Git repository as a signed Hypercore git bundle.
   */
  async publishRepo({ repoDir, repoSlug, description = '' }) {
    const res = await this.git.publishRepositoryBundle({
      repoDir,
      repoSlug,
      description
    });

    const metadata = {
      repoSlug: res.repoSlug,
      description: res.description,
      headCommit: res.headCommit,
      bundleSha256: res.bundleSha256,
      feedKeyHex: res.feedKeyHex,
      seq: res.seq,
      publishedAtMs: Date.now(),
      source: 'local'
    };
    await this.gitCtx.storage.put(`repo/${res.repoSlug}`, metadata);

    return {
      repoSlug: res.repoSlug,
      description: res.description,
      headCommit: res.headCommit,
      bundleSha256: res.bundleSha256,
      feedKeyHex: res.feedKeyHex,
      seq: res.seq
    };
  }

  /**
   * Clone a repository from a peer Hypercore git bundle feed.
   */
  async cloneRepo({ feedKeyHex, targetDir, minBlocks = 1 }) {
    const normalized = normalizeFeedKeyHex(feedKeyHex, 'feedKeyHex');
    const res = await this.git.cloneRepositoryFromFeed({
      feedKeyHex: normalized,
      targetDir,
      minBlocks
    });

    const changed = appendUniqueHex(this.config.watchedFeeds.gitFeeds, [normalized], 'feedKeyHex');
    if (changed) {
      await this._saveConfig();
    }

    await this.gitCtx.storage.put(`repo/${res.repoSlug}`, {
      repoSlug: res.repoSlug,
      headCommit: res.headCommit,
      bundleSha256: res.bundleSha256,
      feedKeyHex: normalized,
      authorId: res.authorId,
      targetDir: res.targetDir,
      clonedAtMs: Date.now(),
      source: 'remote'
    });

    return {
      ...res,
      feedKeyHex: normalized
    };
  }

  /**
   * List published, cloned, and watched Git repository feeds.
   */
  async listRepos() {
    const keys = await this.gitCtx.storage.listKeys();
    const repos = [];
    const seenFeeds = new Set();

    for (const key of keys) {
      if (!key.startsWith('repo/')) continue;
      const item = await this.gitCtx.storage.get(key);
      if (!item) continue;
      if (item.feedKeyHex) {
        seenFeeds.add(String(item.feedKeyHex).toLowerCase());
      }
      repos.push(item);
    }

    for (const fk of this.config.watchedFeeds.gitFeeds || []) {
      const lower = String(fk).toLowerCase();
      if (!seenFeeds.has(lower)) {
        repos.push({
          feedKeyHex: lower,
          source: 'watched'
        });
      }
    }

    repos.sort((a, b) =>
      String(a.repoSlug || a.feedKeyHex).localeCompare(String(b.repoSlug || b.feedKeyHex))
    );
    return repos;
  }

  /**
   * Publish an issue or patch to a repository collaboration feed.
   */
  async publishCollab({ repoSlug, kind = 'patch', title, body, diffText = '' }) {
    return this.git.publishIssueOrPatch({
      repoSlug,
      kind,
      title,
      body,
      diffText
    });
  }

  /**
   * List issues and patches from a repository collaboration feed.
   */
  async listCollab({ feedKeyHex, minBlocks = 0 }) {
    const normalized = normalizeFeedKeyHex(feedKeyHex, 'feedKeyHex');
    return this.git.listIssuesAndPatches({
      feedKeyHex: normalized,
      minBlocks
    });
  }

  _upsertVpnGatewayRecord(record, { preserveControlUrl = false } = {}) {
    const idx = this.config.vpnGateways.findIndex(
      (g) =>
        g.gatewayEd25519Pub.toLowerCase() === record.gatewayEd25519Pub.toLowerCase() ||
        g.name.toLowerCase() === record.name.toLowerCase()
    );
    if (idx >= 0) {
      const existing = this.config.vpnGateways[idx];
      const merged = {
        ...record,
        controlUrl:
          preserveControlUrl && !record.controlUrl ? existing.controlUrl || null : record.controlUrl
      };
      this.config.vpnGateways[idx] = merged;
      return merged;
    }
    this.config.vpnGateways.push(record);
    return record;
  }

  /**
   * Register or update a trusted WireGuard VPN exit gateway descriptor.
   */
  async registerVpnGateway({
    name,
    gatewayEd25519Pub,
    controlUrl = null,
    feedKeyHex = null,
    region = '',
    wgEndpoint = null,
    gatewayWgPubBase64 = null,
    subnetCidr = null,
    ipv6SubnetCidr = null,
    dnsAddresses = [],
    maxDevicesPerMember = null
  }) {
    const cleanName = normalizeSlug(name, 'name');
    const cleanPub = normalizeFeedKeyHex(gatewayEd25519Pub, 'gatewayEd25519Pub');
    const cleanControlUrl = normalizeOptionalHttpUrl(
      controlUrl,
      true,
      'INVALID_CONTROL_URL',
      'controlUrl'
    );
    const cleanFeedKey =
      typeof feedKeyHex === 'string' && feedKeyHex.trim().length > 0
        ? normalizeFeedKeyHex(feedKeyHex, 'feedKeyHex')
        : null;

    const cleanDns = Array.isArray(dnsAddresses)
      ? dnsAddresses.map((d) => String(d || '').trim()).filter(Boolean)
      : typeof dnsAddresses === 'string' && dnsAddresses.trim().length > 0
        ? dnsAddresses
            .split(',')
            .map((d) => d.trim())
            .filter(Boolean)
        : [];

    let cleanMaxDevices = null;
    if (maxDevicesPerMember !== null && maxDevicesPerMember !== undefined && maxDevicesPerMember !== '') {
      const parsedMax = Number(maxDevicesPerMember);
      if (!Number.isInteger(parsedMax) || parsedMax < 1) {
        throw new ClientSessionError('INVALID_MAX_DEVICES', 'maxDevicesPerMember must be a positive integer');
      }
      cleanMaxDevices = parsedMax;
    }

    const record = {
      name: cleanName,
      gatewayEd25519Pub: cleanPub,
      controlUrl: cleanControlUrl,
      feedKeyHex: cleanFeedKey,
      region: typeof region === 'string' ? region.trim() : '',
      wgEndpoint:
        typeof wgEndpoint === 'string' && wgEndpoint.trim().length > 0 ? wgEndpoint.trim() : null,
      gatewayWgPubBase64:
        typeof gatewayWgPubBase64 === 'string' && gatewayWgPubBase64.trim().length > 0
          ? gatewayWgPubBase64.trim()
          : null,
      subnetCidr:
        typeof subnetCidr === 'string' && subnetCidr.trim().length > 0 ? subnetCidr.trim() : null,
      ipv6SubnetCidr:
        typeof ipv6SubnetCidr === 'string' && ipv6SubnetCidr.trim().length > 0
          ? ipv6SubnetCidr.trim()
          : null,
      dnsAddresses: cleanDns,
      maxDevicesPerMember: cleanMaxDevices
    };

    const stored = this._upsertVpnGatewayRecord(record);
    if (cleanFeedKey) {
      appendUniqueHex(this.config.watchedFeeds.vpnGatewayFeeds, [cleanFeedKey], 'feedKeyHex');
    }
    await this._saveConfig();
    return { ...stored, dnsAddresses: [...stored.dnsAddresses] };
  }

  /**
   * Sync verified WireGuard VPN gateway announcements from Hypercore feeds.
   */
  async syncVpnGateways({ gatewayFeedKeys = [], timeoutMs = 4000 } = {}) {
    const passedFeeds = dedupeHexList(gatewayFeedKeys, true, 'gatewayFeedKeys');
    let configChanged = false;
    if (passedFeeds.length > 0) {
      configChanged =
        appendUniqueHex(this.config.watchedFeeds.vpnGatewayFeeds, passedFeeds, 'gatewayFeedKeys') ||
        configChanged;
    }

    const allFeeds = dedupeHexList(
      [...(this.config.watchedFeeds.vpnGatewayFeeds || []), ...passedFeeds],
      false
    );
    const meshNode = this.runtime.meshNode || this.runtime._meshNode;
    let syncedCount = 0;

    for (const feedKeyHex of allFeeds) {
      const replica = await meshNode.openRemoteReplica(
        feedKeyHex,
        `vpn-gw-${feedKeyHex.slice(0, 12)}`,
        { valueEncoding: 'json' }
      );
      const deadline = Date.now() + timeoutMs;
      await replica.update({ wait: false }).catch(() => {});
      while (replica.length < 1 && Date.now() < deadline && !replica.closed) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        await replica.update({ wait: false }).catch(() => {});
      }

      let latest = null;
      for (let i = replica.length - 1; i >= 0; i -= 1) {
        const remaining = Math.max(100, deadline - Date.now());
        const entry = await replica.get(i, { wait: true, timeout: remaining }).catch(() => null);
        if (entry && verifyVpnGatewayAnnouncement(entry)) {
          latest = entry;
          break;
        }
      }

      if (latest) {
        const rawName = latest.name || latest.gatewayId || `exit-${feedKeyHex.slice(0, 8)}`;
        const cleanName = SLUG_RE.test(String(rawName).trim())
          ? String(rawName).trim()
          : sanitizeFeedSegment(rawName);
        const record = {
          name: cleanName,
          gatewayEd25519Pub: String(latest.gatewayEd25519Pub).trim().toLowerCase(),
          controlUrl: null,
          feedKeyHex,
          region: typeof latest.region === 'string' ? latest.region.trim() : '',
          wgEndpoint:
            typeof latest.wgEndpoint === 'string' && latest.wgEndpoint.trim()
              ? latest.wgEndpoint.trim()
              : null,
          gatewayWgPubBase64:
            typeof latest.gatewayWgPubBase64 === 'string' && latest.gatewayWgPubBase64.trim()
              ? latest.gatewayWgPubBase64.trim()
              : null,
          subnetCidr:
            typeof latest.subnetCidr === 'string' && latest.subnetCidr.trim()
              ? latest.subnetCidr.trim()
              : null,
          ipv6SubnetCidr:
            typeof latest.ipv6SubnetCidr === 'string' && latest.ipv6SubnetCidr.trim()
              ? latest.ipv6SubnetCidr.trim()
              : null,
          dnsAddresses: Array.isArray(latest.dnsAddresses)
            ? latest.dnsAddresses.map((d) => String(d || '').trim()).filter(Boolean)
            : [],
          maxDevicesPerMember:
            Number.isInteger(latest.maxDevicesPerMember) && latest.maxDevicesPerMember > 0
              ? latest.maxDevicesPerMember
              : null
        };
        this._upsertVpnGatewayRecord(record, { preserveControlUrl: true });
        syncedCount += 1;
        configChanged = true;
      }
    }

    if (configChanged) {
      await this._saveConfig();
    }
    return {
      syncedCount,
      gateways: this.listVpnGateways()
    };
  }

  /**
   * Return a copy of registered WireGuard VPN exit gateways.
   */
  listVpnGateways() {
    return this.config.vpnGateways.map((g) => ({
      ...g,
      dnsAddresses: [...(g.dnsAddresses || [])]
    }));
  }

  _resolveVpnGateway(gatewayRef) {
    if (typeof gatewayRef !== 'string' || gatewayRef.trim().length === 0) {
      throw new ClientSessionError('VPN_GATEWAY_NOT_FOUND', 'VPN gateway name or public key is required');
    }
    const needle = gatewayRef.trim().toLowerCase();
    const match = this.config.vpnGateways.find(
      (g) => g.gatewayEd25519Pub.toLowerCase() === needle || g.name.toLowerCase() === needle
    );
    if (!match) {
      throw new ClientSessionError('VPN_GATEWAY_NOT_FOUND', `Unknown VPN gateway "${gatewayRef.trim()}"`);
    }
    return match;
  }

  async _sendVpnRequest(gw, action, request) {
    if (gw.controlUrl) {
      return sendVpnControlRequestOverHttp({
        controlUrl: gw.controlUrl,
        action,
        request,
        fetchImpl: this.fetchImpl
      });
    }
    return sendVpnControlRequestOverDht({
      bootstrap: this.config.bootstrapEndpoints,
      gatewayEd25519Pub: gw.gatewayEd25519Pub,
      request
    });
  }

  /**
   * Enroll a local device on a WireGuard VPN exit gateway and write its 0600 .conf file.
   */
  async enrollVpnDevice({ gateway, deviceId, ttlDays = 90, allowedIps = '0.0.0.0/0, ::/0' }) {
    const gw = this._resolveVpnGateway(gateway);
    if (typeof deviceId !== 'string' || deviceId.trim().length === 0) {
      throw new ClientSessionError('INVALID_DEVICE_ID', 'deviceId is required');
    }
    const cleanDeviceId = deviceId.trim();
    const parsedTtlDays = Number(ttlDays);
    if (!Number.isInteger(parsedTtlDays) || parsedTtlDays < 1) {
      throw new ClientSessionError('INVALID_TTL_DAYS', 'ttlDays must be a positive integer');
    }

    const { request, device: subkeyDevice } = createSignedVpnEnrollRequest({
      identity: this.identity,
      gatewayEd25519Pub: gw.gatewayEd25519Pub,
      deviceId: cleanDeviceId,
      ttlSeconds: parsedTtlDays * 86400
    });

    const resp = await this._sendVpnRequest(gw, 'enroll', request);
    if (!resp || resp.ok !== true || !resp.peer) {
      throw new ClientSessionError(
        (resp && resp.error) || 'VPN_ENROLL_FAILED',
        (resp && resp.message) || 'VPN device enrollment failed'
      );
    }

    if (resp.gateway && typeof resp.gateway === 'object') {
      if (resp.gateway.wgEndpoint) gw.wgEndpoint = String(resp.gateway.wgEndpoint).trim();
      if (resp.gateway.gatewayWgPubBase64) {
        gw.gatewayWgPubBase64 = String(resp.gateway.gatewayWgPubBase64).trim();
      }
      if (resp.gateway.subnetCidr) gw.subnetCidr = String(resp.gateway.subnetCidr).trim();
      if (resp.gateway.ipv6SubnetCidr !== undefined) {
        gw.ipv6SubnetCidr = resp.gateway.ipv6SubnetCidr
          ? String(resp.gateway.ipv6SubnetCidr).trim()
          : null;
      }
      if (Array.isArray(resp.gateway.dnsAddresses)) {
        gw.dnsAddresses = resp.gateway.dnsAddresses.map((d) => String(d || '').trim()).filter(Boolean);
      }
      if (resp.gateway.region !== undefined) {
        gw.region = String(resp.gateway.region || '').trim();
      }
      if (
        Number.isInteger(resp.gateway.maxDevicesPerMember) &&
        resp.gateway.maxDevicesPerMember > 0
      ) {
        gw.maxDevicesPerMember = resp.gateway.maxDevicesPerMember;
      }
      if (
        typeof resp.gateway.gatewayFeedKeyHex === 'string' &&
        HEX_64_RE.test(resp.gateway.gatewayFeedKeyHex.trim())
      ) {
        const fk = resp.gateway.gatewayFeedKeyHex.trim().toLowerCase();
        gw.feedKeyHex = fk;
        appendUniqueHex(this.config.watchedFeeds.vpnGatewayFeeds, [fk], 'feedKeyHex');
      }
    }

    const peer = resp.peer;
    const configText = renderWireGuardClientConfig({
      privateKeyBase64: subkeyDevice.wgPrivateKeyBase64,
      addressCidr: peer.addressCidr || `${peer.assignedIpv4}/24`,
      ipv6AddressCidr: peer.ipv6AddressCidr || null,
      dns: gw.dnsAddresses || [],
      gatewayPublicKeyBase64: gw.gatewayWgPubBase64,
      endpoint: gw.wgEndpoint,
      allowedIps
    });

    const vpnDir = path.join(this.memberDir, 'vpn');
    await fs.mkdir(vpnDir, { recursive: true, mode: 0o700 });
    await fs.chmod(vpnDir, 0o700);
    const confName = `${sanitizeFeedSegment(gw.name)}-${sanitizeFeedSegment(cleanDeviceId)}.conf`;
    const configPath = path.join(vpnDir, confName);
    await fs.writeFile(configPath, configText, { encoding: 'utf8', mode: 0o600 });
    await fs.chmod(configPath, 0o600);

    const deviceRecord = {
      deviceId: peer.deviceId || cleanDeviceId,
      gatewayName: gw.name,
      gatewayEd25519Pub: gw.gatewayEd25519Pub,
      wgPublicKeyBase64: peer.wgPublicKeyBase64 || subkeyDevice.wgPublicKeyBase64,
      assignedIpv4: peer.assignedIpv4,
      assignedIpv6: peer.assignedIpv6 || null,
      wgEndpoint: gw.wgEndpoint || null,
      dnsAddresses: [...(gw.dnsAddresses || [])],
      configPath,
      issuedAt: peer.issuedAt ?? subkeyDevice.issuedAt,
      expiresAt: peer.expiresAt ?? subkeyDevice.expiresAt,
      revokedAt: peer.revokedAt ?? null
    };

    const existingIdx = this.config.vpnDevices.findIndex(
      (d) =>
        d.gatewayEd25519Pub.toLowerCase() === gw.gatewayEd25519Pub.toLowerCase() &&
        d.deviceId === deviceRecord.deviceId
    );
    if (existingIdx >= 0) {
      this.config.vpnDevices[existingIdx] = deviceRecord;
    } else {
      this.config.vpnDevices.push(deviceRecord);
    }

    await this._saveConfig();

    return {
      device: { ...deviceRecord, dnsAddresses: [...deviceRecord.dnsAddresses] },
      gateway: { ...gw, dnsAddresses: [...(gw.dnsAddresses || [])] },
      configText,
      configPath,
      qr: encodeQrMatrix(configText)
    };
  }

  /**
   * List local enrolled VPN devices, optionally filtered and merged with remote gateway state.
   */
  async listVpnDevices({ gateway = null, remote = false } = {}) {
    let resolvedGw = null;
    if (gateway !== null && gateway !== undefined && String(gateway).trim().length > 0) {
      resolvedGw = this._resolveVpnGateway(gateway);
    }

    const localFiltered = this.config.vpnDevices
      .filter(
        (d) =>
          !resolvedGw ||
          d.gatewayEd25519Pub.toLowerCase() === resolvedGw.gatewayEd25519Pub.toLowerCase()
      )
      .map((d) => ({
        ...d,
        dnsAddresses: [...(d.dnsAddresses || [])]
      }));

    if (remote === true && resolvedGw) {
      const request = createSignedVpnListRequest({
        identity: this.identity,
        gatewayEd25519Pub: resolvedGw.gatewayEd25519Pub
      });
      const resp = await this._sendVpnRequest(resolvedGw, 'list', request);
      if (!resp || resp.ok !== true || !Array.isArray(resp.devices)) {
        throw new ClientSessionError(
          (resp && resp.error) || 'VPN_LIST_FAILED',
          (resp && resp.message) || 'Failed to query remote VPN devices'
        );
      }

      const localById = new Map(localFiltered.map((d) => [d.deviceId, d]));
      const merged = [];
      const seenIds = new Set();

      for (const rPeer of resp.devices) {
        const local = localById.get(rPeer.deviceId) || null;
        seenIds.add(rPeer.deviceId);
        merged.push({
          deviceId: rPeer.deviceId,
          gatewayName: resolvedGw.name,
          gatewayEd25519Pub: resolvedGw.gatewayEd25519Pub,
          wgPublicKeyBase64: rPeer.wgPublicKeyBase64,
          assignedIpv4: rPeer.assignedIpv4,
          assignedIpv6: rPeer.assignedIpv6 || null,
          wgEndpoint: (local && local.wgEndpoint) || resolvedGw.wgEndpoint || null,
          dnsAddresses: local ? [...local.dnsAddresses] : [...(resolvedGw.dnsAddresses || [])],
          configPath: local ? local.configPath : null,
          issuedAt: rPeer.issuedAt,
          expiresAt: rPeer.expiresAt,
          revokedAt: rPeer.revokedAt ?? null,
          inLocal: Boolean(local),
          inRemote: true
        });
      }

      for (const local of localFiltered) {
        if (!seenIds.has(local.deviceId)) {
          merged.push({
            ...local,
            inLocal: true,
            inRemote: false
          });
        }
      }

      return merged;
    }

    return localFiltered;
  }

  /**
   * Revoke an enrolled VPN device on the gateway and delete its local 0600 .conf file.
   */
  async revokeVpnDevice({ gateway, deviceId, reason = 'revoked' }) {
    const gw = this._resolveVpnGateway(gateway);
    if (typeof deviceId !== 'string' || deviceId.trim().length === 0) {
      throw new ClientSessionError('INVALID_DEVICE_ID', 'deviceId is required');
    }
    const cleanDeviceId = deviceId.trim();

    const request = createSignedVpnRevokeRequest({
      identity: this.identity,
      gatewayEd25519Pub: gw.gatewayEd25519Pub,
      deviceId: cleanDeviceId,
      reason
    });
    const resp = await this._sendVpnRequest(gw, 'revoke', request);
    if (!resp || resp.ok !== true) {
      throw new ClientSessionError(
        (resp && resp.error) || 'VPN_REVOKE_FAILED',
        (resp && resp.message) || 'VPN device revocation failed'
      );
    }

    const revokedAt = Number.isFinite(resp.revokedAt)
      ? resp.revokedAt
      : Math.floor(Date.now() / 1000);
    const localDevice = this.config.vpnDevices.find(
      (d) =>
        d.gatewayEd25519Pub.toLowerCase() === gw.gatewayEd25519Pub.toLowerCase() &&
        d.deviceId === cleanDeviceId
    );
    if (localDevice) {
      localDevice.revokedAt = revokedAt;
      if (localDevice.configPath) {
        await fs.rm(localDevice.configPath, { force: true }).catch(() => {});
      }
    }
    const fallbackConfPath = path.join(
      this.memberDir,
      'vpn',
      `${sanitizeFeedSegment(gw.name)}-${sanitizeFeedSegment(cleanDeviceId)}.conf`
    );
    await fs.rm(fallbackConfPath, { force: true }).catch(() => {});

    await this._saveConfig();
    return {
      ok: true,
      deviceId: cleanDeviceId,
      gatewayName: gw.name,
      revoked: true,
      revokedAt
    };
  }

  /**
   * Read the local 0600 WireGuard .conf file and QR matrix for an enrolled device.
   */
  async getVpnDeviceConfig({ gateway, deviceId }) {
    const gw = this._resolveVpnGateway(gateway);
    if (typeof deviceId !== 'string' || deviceId.trim().length === 0) {
      throw new ClientSessionError('INVALID_DEVICE_ID', 'deviceId is required');
    }
    const cleanDeviceId = deviceId.trim();
    const device = this.config.vpnDevices.find(
      (d) =>
        d.gatewayEd25519Pub.toLowerCase() === gw.gatewayEd25519Pub.toLowerCase() &&
        d.deviceId === cleanDeviceId
    );
    if (!device) {
      throw new ClientSessionError(
        'VPN_DEVICE_NOT_FOUND',
        `VPN device "${cleanDeviceId}" not found for gateway "${gw.name}"`
      );
    }
    if (device.revokedAt !== null && device.revokedAt !== undefined) {
      throw new ClientSessionError(
        'VPN_DEVICE_REVOKED',
        `VPN device "${cleanDeviceId}" has been revoked`
      );
    }
    if (!device.configPath) {
      throw new ClientSessionError(
        'VPN_CONFIG_NOT_FOUND',
        `No local WireGuard config path stored for device "${cleanDeviceId}"`
      );
    }

    let configText;
    try {
      configText = await fs.readFile(device.configPath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw new ClientSessionError(
          'VPN_CONFIG_NOT_FOUND',
          `WireGuard config file not found at ${device.configPath}`
        );
      }
      throw new ClientSessionError(
        'FILE_READ_ERROR',
        `Failed to read WireGuard config file: ${err.message}`
      );
    }

    return {
      device: { ...device, dnsAddresses: [...(device.dnsAddresses || [])] },
      configText,
      qr: encodeQrMatrix(configText)
    };
  }

  /**
   * Close the underlying CommonwealthRuntime and release Hyperswarm sockets and locks.
   */
  async close() {
    if (this._closed) return;
    this._closed = true;
    await this.runtime.close();
  }
}

module.exports = {
  MemberClientSession,
  ClientSessionError,
  DEFAULT_BOOTSTRAP
};
