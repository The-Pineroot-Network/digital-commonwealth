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
const { ResendMailBridge } = require('../bridges/resend/resend_mail_bridge');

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

function normalizeConfig(raw) {
  const watched = raw && typeof raw.watchedFeeds === 'object' && raw.watchedFeeds ? raw.watchedFeeds : {};
  const knownPeers = Array.isArray(raw && raw.knownPeers)
    ? raw.knownPeers.map(sanitizePeerRecord).filter(Boolean)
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
    bootstrapEndpoints: normalizeEndpointArray(raw && raw.bootstrapEndpoints),
    knownPeers,
    trustedGatewayEd25519Pubs: dedupeHexList(raw && raw.trustedGatewayEd25519Pubs, false),
    watchedFeeds: {
      mailOutboxes: dedupeHexList(watched.mailOutboxes, false),
      channelKeyOutboxes: dedupeHexList(watched.channelKeyOutboxes, false),
      gatewayFeeds: dedupeHexList(watched.gatewayFeeds, false),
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
    resendFromAddress = null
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
        resendFromAddress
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
      bootstrapEndpoints: [...this.config.bootstrapEndpoints],
      activePeerConnections: this.runtime._meshNode.activeSockets.size,
      outboxFeeds: this.getLocalOutboxFeedKeys(),
      knownMembers: this.listMembers(),
      watchedFeeds: this.getWatchedFeeds(),
      outboundGatewayConfigured: Boolean(this.resendBridge && this.resendFromAddress),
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
