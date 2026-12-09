'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');

const { parseNumericEndpoint } = require('../packages/mesh');
const { MemberClientSession } = require('../client/session');

class CliCommandError extends Error {
  constructor(message, code = 'CLI_USAGE_ERROR') {
    super(message);
    this.name = 'CliUsageError';
    this.code = code;
  }
}

const SESSION_OPTIONS = {
  dir: { type: 'string' },
  passphrase: { type: 'string' },
  'passphrase-file': { type: 'string' },
  bootstrap: { type: 'string' },
  'contact-bundle': { type: 'string' },
  ledger: { type: 'string' },
  'charter-feed': { type: 'string' },
  domain: { type: 'string' },
  json: { type: 'boolean', default: false }
};

function emitOutput(io, asJson, payload, textLines) {
  if (asJson) {
    io.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    io.stdout.write(`${textLines.join('\n')}\n`);
  }
}

function requireOption(values, name) {
  const val = values[name];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new CliCommandError(`Missing required option --${name}`);
  }
  return val.trim();
}

function splitCsv(raw) {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return [];
  }
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function parseNonNegativeInt(raw, fallback, flagName) {
  if (raw === undefined) return fallback;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new CliCommandError(`${flagName} must be a non-negative integer`);
  }
  return Number(trimmed);
}

function parseBootstrapArg(rawBootstrap) {
  const items = splitCsv(rawBootstrap);
  if (items.length === 0) {
    throw new CliCommandError('Bootstrap list must contain at least one numeric ip:port endpoint');
  }
  return items.map((ep) => parseNumericEndpoint(ep).formatted);
}

async function readJsonFile(filePath, label) {
  let raw;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    throw new CliCommandError(`Failed to read ${label}: ${err.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new CliCommandError(`Invalid JSON in ${label}: ${err.message}`);
  }
}

async function resolvePassphrase(values) {
  if (typeof values.passphrase === 'string' && values.passphrase.length > 0) {
    return values.passphrase;
  }
  if (typeof values['passphrase-file'] === 'string' && values['passphrase-file'].trim().length > 0) {
    const filePath = path.resolve(values['passphrase-file'].trim());
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      throw new CliCommandError(`Failed to read --passphrase-file: ${err.message}`);
    }
    const stripped = raw.replace(/[\r\n]+$/, '');
    if (stripped.length === 0) {
      throw new CliCommandError('Passphrase file is empty');
    }
    return stripped;
  }
  if (typeof process.env.CW_PASSPHRASE === 'string' && process.env.CW_PASSPHRASE.length > 0) {
    return process.env.CW_PASSPHRASE;
  }
  throw new CliCommandError('Missing passphrase (provide --passphrase, --passphrase-file, or CW_PASSPHRASE)');
}

async function resolveResendApiKey(values) {
  if (typeof values['resend-api-key'] === 'string' && values['resend-api-key'].trim().length > 0) {
    return values['resend-api-key'].trim();
  }
  const keyFileRaw =
    typeof values['resend-api-key-file'] === 'string' && values['resend-api-key-file'].trim().length > 0
      ? values['resend-api-key-file'].trim()
      : typeof process.env.CW_RESEND_API_KEY_FILE === 'string' &&
          process.env.CW_RESEND_API_KEY_FILE.trim().length > 0
        ? process.env.CW_RESEND_API_KEY_FILE.trim()
        : '';
  if (keyFileRaw) {
    const filePath = path.resolve(keyFileRaw);
    let raw;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      throw new CliCommandError(`Failed to read --resend-api-key-file: ${err.message}`);
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      throw new CliCommandError('Resend API key file is empty');
    }
    return trimmed;
  }
  if (typeof process.env.CW_RESEND_API_KEY === 'string' && process.env.CW_RESEND_API_KEY.trim().length > 0) {
    return process.env.CW_RESEND_API_KEY.trim();
  }
  return undefined;
}

function resolveMemberDir(values) {
  const raw =
    typeof values.dir === 'string' && values.dir.trim().length > 0
      ? values.dir.trim()
      : typeof process.env.CW_MEMBER_DIR === 'string' && process.env.CW_MEMBER_DIR.trim().length > 0
        ? process.env.CW_MEMBER_DIR.trim()
        : '';
  if (!raw) {
    throw new CliCommandError('Missing member directory (provide --dir or CW_MEMBER_DIR)');
  }
  return path.resolve(raw);
}

async function openSessionFromValues(values, extra = {}) {
  const memberDir = resolveMemberDir(values);
  const passphrase = await resolvePassphrase(values);
  const bootstrap = values.bootstrap !== undefined ? parseBootstrapArg(values.bootstrap) : undefined;
  const contactBundlePath = values['contact-bundle'] ? path.resolve(values['contact-bundle'].trim()) : undefined;
  const ledgerPath = values.ledger ? path.resolve(values.ledger.trim()) : undefined;
  const charterFeedKeyHex = values['charter-feed'] ? values['charter-feed'].trim() : undefined;
  const localDomain = values.domain ? values.domain.trim() : undefined;
  const gatewayFeedKeys = splitCsv(values['gateway-feed']);
  const trustedGatewayEd25519Pubs = splitCsv(values['gateway-pub']);

  let resendBridge;
  if (extra.resendApiKey) {
    resendBridge = {
      apiKey: extra.resendApiKey,
      fromAddress: extra.resendFrom || undefined
    };
  }

  return MemberClientSession.open({
    memberDir,
    passphrase,
    bootstrap,
    contactBundlePath,
    ledgerPath,
    charterFeedKeyHex,
    localDomain,
    gatewayFeedKeys: gatewayFeedKeys.length > 0 ? gatewayFeedKeys : undefined,
    trustedGatewayEd25519Pubs:
      trustedGatewayEd25519Pubs.length > 0 ? trustedGatewayEd25519Pubs : undefined,
    resendBridge
  });
}

function splitActionAndFlags(args, commandName, validActions) {
  let action = null;
  const rest = [];
  for (const token of args) {
    if (action === null && !token.startsWith('-')) {
      action = token;
    } else {
      rest.push(token);
    }
  }
  if (!action || !validActions.includes(action)) {
    throw new CliCommandError(
      `Usage: cw ${commandName} <${validActions.join('|')}> [options]`
    );
  }
  return { action, rest };
}

async function handleStatus(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: { ...SESSION_OPTIONS }
  });
  const asJson = Boolean(globalJson || values.json);
  const session = await openSessionFromValues(values);
  try {
    const status = session.getStatus();
    const lines = [
      `Member: ${status.member.label} (${status.member.id})`,
      `Commonwealth: ${status.commonwealthName}`,
      `Charter key: ${status.charterPubHex || '(none)'}`,
      `Bootstrap endpoints: ${status.bootstrapEndpoints.join(', ')}`,
      `Mail outbox feed: ${status.outboxFeeds.mailOutboxFeedKeyHex || '(none)'}`,
      `Channels outbox feed: ${status.outboxFeeds.channelsOutboxFeedKeyHex || '(none)'}`,
      `Known members: ${status.knownMembers.length}`,
      `Active peer connections: ${status.activePeerConnections}`
    ];
    emitOutput(io, asJson, { ok: true, ...status }, lines);
    return 0;
  } finally {
    await session.close();
  }
}

async function handlePeer(args, io, globalJson) {
  const { action, rest } = splitActionAndFlags(args, 'peer', ['add', 'list']);

  if (action === 'add') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        profile: { type: 'string' },
        'member-id': { type: 'string' },
        id: { type: 'string' },
        label: { type: 'string' },
        'ed25519-pub': { type: 'string' },
        'x25519-pub': { type: 'string' },
        'mail-feed': { type: 'string' },
        'room-key-feed': { type: 'string' }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    let peerInput = {};
    if (values.profile) {
      const prof = await readJsonFile(path.resolve(values.profile.trim()), 'public-profile.json');
      peerInput = {
        id: prof.id,
        label: prof.label,
        ed25519Pub: prof.ed25519Pub,
        x25519Pub: prof.x25519Pub
      };
    }

    const id = values['member-id'] || values.id || peerInput.id;
    const label = values.label || peerInput.label;
    const ed25519Pub = values['ed25519-pub'] || peerInput.ed25519Pub;
    const x25519Pub = values['x25519-pub'] || peerInput.x25519Pub;

    const session = await openSessionFromValues(values);
    try {
      const peer = await session.addKnownPeer({
        id,
        label,
        ed25519Pub,
        x25519Pub,
        mailOutboxFeedKey: values['mail-feed'] ? values['mail-feed'].trim() : null,
        channelsOutboxFeedKey: values['room-key-feed'] ? values['room-key-feed'].trim() : null
      });
      emitOutput(io, asJson, { ok: true, peer }, [
        `Added peer ${peer.label} (${peer.id})`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  const { values } = parseArgs({
    args: rest,
    allowPositionals: false,
    strict: true,
    options: { ...SESSION_OPTIONS }
  });
  const asJson = Boolean(globalJson || values.json);
  const session = await openSessionFromValues(values);
  try {
    const members = session.listMembers();
    const lines = members.map(
      (m) => `${m.label} (${m.id})${m.isSelf ? ' [self]' : ''}`
    );
    emitOutput(io, asJson, { ok: true, members }, lines);
    return 0;
  } finally {
    await session.close();
  }
}

async function handleRoom(args, io, globalJson) {
  const { action, rest } = splitActionAndFlags(args, 'room', [
    'create',
    'list',
    'post',
    'read',
    'sync',
    'watch'
  ]);

  if (action === 'create') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        slug: { type: 'string' },
        title: { type: 'string' },
        members: { type: 'string' },
        'public-archive': { type: 'boolean', default: false },
        'urbit-bridge': { type: 'boolean', default: false }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const slug = requireOption(values, 'slug');
    const title = values.title ? values.title.trim() : slug;
    const memberIds = splitCsv(values.members);

    const session = await openSessionFromValues(values);
    try {
      const created = await session.createRoom({
        slug,
        title,
        memberIds,
        publicArchiveOptIn: Boolean(values['public-archive']),
        urbitBridgeOptIn: Boolean(values['urbit-bridge'])
      });
      emitOutput(io, asJson, { ok: true, ...created }, [
        `Created ${created.visibility} room "${created.slug}" (${created.title})`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  if (action === 'list') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: { ...SESSION_OPTIONS }
    });
    const asJson = Boolean(globalJson || values.json);
    const session = await openSessionFromValues(values);
    try {
      const rooms = await session.listRooms();
      const lines =
        rooms.length === 0
          ? ['No rooms stored locally']
          : rooms.map((r) => `${r.slug} [${r.visibility}] (${r.title})`);
      emitOutput(io, asJson, { ok: true, rooms }, lines);
      return 0;
    } finally {
      await session.close();
    }
  }

  if (action === 'sync') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        from: { type: 'string' },
        'min-blocks': { type: 'string' }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const senderFeedKeys = splitCsv(values.from);
    const minBlocks = parseNonNegativeInt(values['min-blocks'], 0, '--min-blocks');

    const session = await openSessionFromValues(values);
    try {
      const synced = await session.syncRoomKeys({ senderFeedKeys, minBlocks });
      emitOutput(io, asJson, { ok: true, ...synced }, [
        `Synced ${synced.syncedCount} room key(s)`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  if (action === 'watch') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        slug: { type: 'string' },
        feed: { type: 'string' }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const slug = requireOption(values, 'slug');
    const feedKeyHex = requireOption(values, 'feed');

    const session = await openSessionFromValues(values);
    try {
      const watched = await session.watchRoomFeed({ slug, feedKeyHex });
      emitOutput(io, asJson, { ok: true, ...watched }, [
        `Watching ${watched.watchedWriterFeedKeys.length} writer feed(s) for room "${watched.slug}"`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  if (action === 'post') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        slug: { type: 'string' },
        text: { type: 'string' },
        'acknowledge-public-archive': { type: 'boolean', default: false }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const slug = requireOption(values, 'slug');
    const text = requireOption(values, 'text');

    const session = await openSessionFromValues(values);
    try {
      const posted = await session.postRoomMessage({
        slug,
        text,
        acknowledgePublicArchive: Boolean(values['acknowledge-public-archive'])
      });
      emitOutput(io, asJson, { ok: true, ...posted }, [
        `Posted to "${posted.slug}" (${posted.visibility}, seq=${posted.seq}, feed=${posted.feedKeyHex})`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  // read
  const { values } = parseArgs({
    args: rest,
    allowPositionals: false,
    strict: true,
    options: {
      ...SESSION_OPTIONS,
      slug: { type: 'string' },
      writer: { type: 'string' },
      writers: { type: 'string' }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const slug = requireOption(values, 'slug');
  const writerFeedKeys = [...splitCsv(values.writer), ...splitCsv(values.writers)];

  const session = await openSessionFromValues(values);
  try {
    const res = await session.readRoomMessages({ slug, writerFeedKeys });
    const lines =
      res.messages.length === 0
        ? [`Room "${slug}" has no messages`]
        : res.messages.map((m) => `[${m.authorLabel}] ${m.text}`);
    emitOutput(io, asJson, { ok: true, ...res }, lines);
    return 0;
  } finally {
    await session.close();
  }
}

async function handleMail(args, io, globalJson) {
  const { action, rest } = splitActionAndFlags(args, 'mail', [
    'send',
    'inbox',
    'sent',
    'sync'
  ]);

  if (action === 'send') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        to: { type: 'string' },
        subject: { type: 'string' },
        body: { type: 'string' },
        thread: { type: 'string' },
        'acknowledge-gateway': { type: 'boolean', default: false },
        'resend-api-key': { type: 'string' },
        'resend-api-key-file': { type: 'string' },
        'resend-from': { type: 'string' }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const to = requireOption(values, 'to');
    const body = typeof values.body === 'string' ? values.body : '';
    if (values.body === undefined) {
      throw new CliCommandError('Missing required option --body');
    }

    const resendApiKey = await resolveResendApiKey(values);
    const session = await openSessionFromValues(values, {
      resendApiKey,
      resendFrom: values['resend-from']
    });
    try {
      const sent = await session.sendMail({
        to,
        subject: values.subject || '',
        body,
        threadId: values.thread || null,
        acknowledgeUnencryptedGateway: Boolean(values['acknowledge-gateway'])
      });
      emitOutput(io, asJson, { ok: true, ...sent }, [
        `Sent ${sent.confidentialityIndicator} message ${sent.messageId} to ${sent.toLabel || sent.toExternalAddress}`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  if (action === 'sync') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        from: { type: 'string' },
        gateway: { type: 'string' },
        'gateway-feed': { type: 'string' },
        'gateway-pub': { type: 'string' },
        'min-blocks': { type: 'string' }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const senderFeedKeys = splitCsv(values.from);
    const gatewayFeedKeys = [...splitCsv(values.gateway), ...splitCsv(values['gateway-feed'])];
    const minBlocks = parseNonNegativeInt(values['min-blocks'], 0, '--min-blocks');

    const session = await openSessionFromValues(values);
    try {
      const res = await session.syncMail({ senderFeedKeys, gatewayFeedKeys, minBlocks });
      emitOutput(io, asJson, { ok: true, ...res }, [
        `Synced mail inbox (${res.inbox.length} message(s))`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  if (action === 'inbox') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        sync: { type: 'boolean', default: false },
        from: { type: 'string' },
        gateway: { type: 'string' },
        'gateway-feed': { type: 'string' },
        'gateway-pub': { type: 'string' },
        'min-blocks': { type: 'string' }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const senderFeedKeys = splitCsv(values.from);
    const gatewayFeedKeys = [...splitCsv(values.gateway), ...splitCsv(values['gateway-feed'])];
    const minBlocks = parseNonNegativeInt(values['min-blocks'], 0, '--min-blocks');

    const session = await openSessionFromValues(values);
    try {
      let messages;
      if (values.sync || senderFeedKeys.length > 0 || gatewayFeedKeys.length > 0) {
        const synced = await session.syncMail({ senderFeedKeys, gatewayFeedKeys, minBlocks });
        messages = synced.inbox;
      } else {
        messages = await session.listInboxMail();
      }
      const lines =
        messages.length === 0
          ? ['Inbox is empty']
          : messages.map(
              (m) => `${m.confidentialityIndicator} From: ${m.senderLabel} | Subject: ${m.subject}`
            );
      emitOutput(io, asJson, { ok: true, messages }, lines);
      return 0;
    } finally {
      await session.close();
    }
  }

  // sent
  const { values } = parseArgs({
    args: rest,
    allowPositionals: false,
    strict: true,
    options: { ...SESSION_OPTIONS }
  });
  const asJson = Boolean(globalJson || values.json);
  const session = await openSessionFromValues(values);
  try {
    const messages = await session.listSentMail();
    const lines =
      messages.length === 0
        ? ['Sent folder is empty']
        : messages.map(
            (m) => `${m.confidentialityIndicator} To: ${m.toLabel} | Subject: ${m.subject}`
          );
    emitOutput(io, asJson, { ok: true, messages }, lines);
    return 0;
  } finally {
    await session.close();
  }
}

async function handleGit(args, io, globalJson) {
  const { action, rest } = splitActionAndFlags(args, 'git', [
    'publish',
    'clone',
    'list'
  ]);

  if (action === 'publish') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        repo: { type: 'string' },
        slug: { type: 'string' },
        description: { type: 'string' }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const repoDir = path.resolve(requireOption(values, 'repo'));
    const repoSlug = requireOption(values, 'slug');
    const description = values.description || '';

    const session = await openSessionFromValues(values);
    try {
      const res = await session.publishRepo({ repoDir, repoSlug, description });
      emitOutput(io, asJson, { ok: true, ...res }, [
        `Published git bundle "${res.repoSlug}" (${res.headCommit.slice(0, 12)}) on feed ${res.feedKeyHex}`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  if (action === 'clone') {
    const { values } = parseArgs({
      args: rest,
      allowPositionals: false,
      strict: true,
      options: {
        ...SESSION_OPTIONS,
        feed: { type: 'string' },
        target: { type: 'string' },
        'min-blocks': { type: 'string' }
      }
    });
    const asJson = Boolean(globalJson || values.json);
    const feedKeyHex = requireOption(values, 'feed');
    const targetDir = path.resolve(requireOption(values, 'target'));
    const minBlocks = parseNonNegativeInt(values['min-blocks'], 1, '--min-blocks');

    const session = await openSessionFromValues(values);
    try {
      const res = await session.cloneRepo({ feedKeyHex, targetDir, minBlocks });
      emitOutput(io, asJson, { ok: true, ...res }, [
        `Cloned "${res.repoSlug}" (${res.headCommit.slice(0, 12)}) into ${res.targetDir}`
      ]);
      return 0;
    } finally {
      await session.close();
    }
  }

  // list
  const { values } = parseArgs({
    args: rest,
    allowPositionals: false,
    strict: true,
    options: { ...SESSION_OPTIONS }
  });
  const asJson = Boolean(globalJson || values.json);
  const session = await openSessionFromValues(values);
  try {
    const repos = await session.listRepos();
    const lines =
      repos.length === 0
        ? ['No repositories published or watched']
        : repos.map((r) => `${r.repoSlug || '(watched)'} [${r.source}] ${r.feedKeyHex}`);
    emitOutput(io, asJson, { ok: true, repos }, lines);
    return 0;
  } finally {
    await session.close();
  }
}

async function handleApp(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      ...SESSION_OPTIONS,
      host: { type: 'string' },
      port: { type: 'string' },
      'resend-api-key': { type: 'string' },
      'resend-api-key-file': { type: 'string' },
      'resend-from': { type: 'string' },
      'gateway-feed': { type: 'string' },
      'gateway-pub': { type: 'string' },
      'launch-url-file': { type: 'string' },
      'auto-sync-seconds': { type: 'string' }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const host = values.host ? values.host.trim() : '127.0.0.1';
  const port = parseNonNegativeInt(values.port, 49740, '--port');
  if (port > 65535) {
    throw new CliCommandError('--port must be between 0 and 65535');
  }
  const autoSyncSeconds = parseNonNegativeInt(
    values['auto-sync-seconds'],
    0,
    '--auto-sync-seconds'
  );
  const rawLaunchUrlFile =
    typeof values['launch-url-file'] === 'string' && values['launch-url-file'].trim().length > 0
      ? values['launch-url-file'].trim()
      : typeof process.env.CW_LAUNCH_URL_FILE === 'string' &&
          process.env.CW_LAUNCH_URL_FILE.trim().length > 0
        ? process.env.CW_LAUNCH_URL_FILE.trim()
        : '';
  const launchUrlFile = rawLaunchUrlFile ? path.resolve(rawLaunchUrlFile) : null;

  const resendApiKey = await resolveResendApiKey(values);
  const session = await openSessionFromValues(values, {
    resendApiKey,
    resendFrom: values['resend-from']
  });

  let webServer = null;
  let autoSyncTimer = null;
  let wroteLaunchUrlFile = false;
  try {
    const { createLoopbackAppServer } = require('../client/web_server');
    webServer = await createLoopbackAppServer({ session, host, port });

    if (launchUrlFile) {
      await fs.mkdir(path.dirname(launchUrlFile), { recursive: true, mode: 0o700 });
      await fs.writeFile(launchUrlFile, `${webServer.launchUrl}\n`, {
        encoding: 'utf8',
        mode: 0o600
      });
      await fs.chmod(launchUrlFile, 0o600);
      wroteLaunchUrlFile = true;
    }

    if (autoSyncSeconds > 0) {
      const intervalMs = Math.max(5, autoSyncSeconds) * 1000;
      let syncInFlight = false;
      autoSyncTimer = setInterval(() => {
        if (syncInFlight) return;
        syncInFlight = true;
        session
          .syncNetwork()
          .catch(() => {})
          .finally(() => {
            syncInFlight = false;
          });
      }, intervalMs);
      autoSyncTimer.unref();
    }

    const readyPayload = {
      ok: true,
      event: 'app_ready',
      host: webServer.host,
      port: webServer.port,
      url: webServer.url,
      launchUrl: webServer.launchUrl,
      memberId: session.identity.id,
      label: session.identity.label
    };
    emitOutput(io, asJson, readyPayload, [
      `Pineroot member app listening on ${webServer.launchUrl}`
    ]);

    await new Promise((resolve) => {
      const onSignal = () => {
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        resolve();
      };
      process.once('SIGINT', onSignal);
      process.once('SIGTERM', onSignal);
    });

    return 0;
  } finally {
    if (autoSyncTimer) {
      clearInterval(autoSyncTimer);
      autoSyncTimer = null;
    }
    if (wroteLaunchUrlFile && launchUrlFile) {
      await fs.rm(launchUrlFile, { force: true }).catch(() => {});
    }
    if (webServer && typeof webServer.close === 'function') {
      await webServer.close().catch(() => {});
    }
    await session.close();
  }
}

module.exports = {
  handleStatus,
  handlePeer,
  handleRoom,
  handleMail,
  handleGit,
  handleApp
};
