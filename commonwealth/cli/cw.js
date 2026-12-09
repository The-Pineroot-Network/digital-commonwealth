#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');

const {
  INVITE_PREFIX,
  generateEd25519Keypair,
  createMemberIdentity,
  publicIdentityView,
  exportPortableIdentityBundle,
  splitSecretShamir,
  combineSecretShamir,
  createInvitePacket,
  decodeAndVerifyInvite,
  createSignedCharterOp,
  CharterLedger
} = require('../packages/charter');

const {
  parseNumericEndpoint,
  createContactBundle,
  verifyContactBundle,
  createColdBackup,
  restoreColdBackup,
  runAllFourDrills
} = require('../packages/mesh');

const { validateAndNormalizeUsabilityRecord } = require('./test12_recorder');
const {
  handleStatus,
  handlePeer,
  handleRoom,
  handleMail,
  handleGit,
  handleApp
} = require('./client_commands');

class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CliUsageError';
    this.code = 'CLI_USAGE_ERROR';
  }
}

const HELP_TEXT = `Digital Commonwealth CLI (cw)

Usage:
  cw <command> [options]

Commands:
  init-stewards   --dir <dir> [--name <commonwealthName>] [--bootstrap <ip:port[,ip:port]>] [--stewards <count>] [--threshold <k>] [--fork-from <ledgerFile>] [--json]
  invite          --dir <dir> [--steward <stewardId>] [--bootstrap <ip:port[,ip:port]>] [--ttl <seconds>] [--hint <nonPiiTag>] [--json]
  onboard         --dir <memberDir> --label <handle> --invite <cw-invite:v0:...> --passphrase <pw> [--stewards-dir <dir>] [--json]
  recover         --share1 <path> --share2 <path> --label <handle> --out <memberDir> --passphrase <pw> [--json]
  contact-verify  --bundle <path> [--expected-signer <pubHex>] [--json]
  backup          --source <dir> --out <file> --passphrase <pw> [--operator <id>] [--json]
  restore         --in <file> --target <dir> --passphrase <pw> [--json]
  record-test12   --in <jsonFile> --out <sanitizedOutFile> [--json]
  drills          [--json]
  status          --dir <memberDir> [--passphrase <pw> | --passphrase-file <file>] [--json]
  peer            <add|list> --dir <memberDir> [--profile <path> | --member-id <id> --ed25519-pub <hex> --x25519-pub <hex>] [--mail-feed <hex>] [--room-key-feed <hex>] [--json]
  room            <create|list|post|read|sync|watch> --dir <memberDir> [--slug <slug>] [--text <msg>] [--members <idOrLabel,...>] [--writer <hex,...>] [--from <hex,...>] [--json]
  mail            <send|inbox|sent|sync> --dir <memberDir> [--to <memberOrEmail>] [--subject <text>] [--body <text>] [--acknowledge-gateway] [--from <hex,...>] [--json]
  git             <publish|clone|list> --dir <memberDir> [--repo <dir> --slug <slug> | --feed <hex> --target <dir>] [--json]
  app             --dir <memberDir> [--host 127.0.0.1] [--port 49740] [--json]
`;

function requireStringOption(values, name) {
  const val = values[name];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new CliUsageError(`Missing required option --${name}`);
  }
  return val.trim();
}

function requireSecretOption(values, name) {
  const val = values[name];
  if (typeof val !== 'string' || val.length === 0) {
    throw new CliUsageError(`Missing required option --${name}`);
  }
  return val;
}

function parseBootstrapList(rawBootstrap) {
  const items = rawBootstrap
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (items.length === 0) {
    throw new CliUsageError('Bootstrap list must contain at least one numeric ip:port endpoint');
  }
  return items.map((ep) => parseNumericEndpoint(ep).formatted);
}

async function ensurePrivateDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true, mode: 0o700 });
  await fs.chmod(dirPath, 0o700);
}

async function writeJsonFile(filePath, data, mode = 0o600) {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode });
  await fs.chmod(filePath, mode);
}

async function readJsonFile(filePath, label = filePath) {
  let raw;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    throw new CliUsageError(`Failed to read ${label}: ${err.message}`);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new CliUsageError(`Invalid JSON in ${label}: ${err.message}`);
  }
}

function extractStandaloneIssuerPub(inviteCode) {
  if (typeof inviteCode !== 'string' || !inviteCode.startsWith(INVITE_PREFIX)) {
    return [];
  }
  const rest = inviteCode.slice(INVITE_PREFIX.length);
  const dotIdx = rest.lastIndexOf('.');
  if (dotIdx <= 0) {
    return [];
  }
  try {
    const parsed = JSON.parse(Buffer.from(rest.slice(0, dotIdx), 'base64url').toString('utf8'));
    if (parsed && parsed.payload && typeof parsed.payload.issuerPub === 'string') {
      return [parsed.payload.issuerPub];
    }
  } catch {
    return [];
  }
  return [];
}

async function loadLedgerFile(stewardsDir) {
  const ledgerPath = path.join(stewardsDir, 'charter-ledger.json');
  const ledgerData = await readJsonFile(ledgerPath, 'charter-ledger.json');
  if (!ledgerData || !Array.isArray(ledgerData.entries)) {
    throw new CliUsageError('Invalid charter-ledger.json format: missing entries array');
  }
  const ledger = CharterLedger.fromEntries(ledgerData.entries);
  return { ledgerPath, entries: ledgerData.entries, ledger };
}

async function loadAttestingStewardSecret(stewardsDir, preferredStewardId, activeStewards) {
  const stewardsSubdir = path.join(stewardsDir, 'stewards');
  const candidates = [];
  if (preferredStewardId && activeStewards[preferredStewardId]) {
    candidates.push(preferredStewardId);
  }
  for (const sid of Object.keys(activeStewards)) {
    if (!candidates.includes(sid)) {
      candidates.push(sid);
    }
  }

  for (const sid of candidates) {
    const candidatePath = path.join(stewardsSubdir, `${sid}.json`);
    try {
      const secret = await readJsonFile(candidatePath, candidatePath);
      if (secret && secret.seedHex && secret.publicKeyHex === activeStewards[sid]) {
        return { stewardId: sid, seedHex: secret.seedHex };
      }
    } catch {
      // Try next active steward file
    }
  }
  throw new CliUsageError('No matching active steward secret found under stewards/ directory');
}

function emitOutput(io, asJson, payload, textLines) {
  if (asJson) {
    io.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    io.stdout.write(`${textLines.join('\n')}\n`);
  }
}

function parseIntOption(raw, min, max, errorMessage) {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d+$/.test(trimmed)) {
    throw new CliUsageError(errorMessage);
  }
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new CliUsageError(errorMessage);
  }
  return value;
}

async function handleInitStewards(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      dir: { type: 'string' },
      name: { type: 'string' },
      bootstrap: { type: 'string' },
      stewards: { type: 'string' },
      threshold: { type: 'string' },
      'fork-from': { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const dir = path.resolve(requireStringOption(values, 'dir'));
  const commonwealthName = values.name ? values.name.trim() : 'Digital Commonwealth';
  if (!commonwealthName) {
    throw new CliUsageError('--name must not be empty');
  }
  const bootstrapEndpoints = parseBootstrapList(values.bootstrap || '127.0.0.1:49737');

  const stewardCount =
    values.stewards !== undefined
      ? parseIntOption(values.stewards, 1, 26, '--stewards must be an integer between 1 and 26')
      : 1;
  const defaultThreshold = stewardCount === 1 ? 1 : Math.floor(stewardCount / 2) + 1;
  const threshold =
    values.threshold !== undefined
      ? parseIntOption(
          values.threshold,
          1,
          stewardCount,
          `--threshold must be an integer between 1 and ${stewardCount}`
        )
      : defaultThreshold;

  let sourceLedger = null;
  if (values['fork-from'] !== undefined) {
    const forkRaw = typeof values['fork-from'] === 'string' ? values['fork-from'].trim() : '';
    if (!forkRaw) {
      throw new CliUsageError('--fork-from must be a non-empty ledger file path');
    }
    const forkPath = path.resolve(forkRaw);
    const sourceData = await readJsonFile(forkPath, 'fork-from ledger');
    if (!sourceData || !Array.isArray(sourceData.entries)) {
      throw new CliUsageError('Invalid --fork-from ledger format: missing entries array');
    }
    sourceLedger = CharterLedger.fromEntries(sourceData.entries);
  }

  const stewardIds = Array.from({ length: stewardCount }, (_, i) => `steward-${String.fromCharCode(97 + i)}`);
  const stewardKeypairs = {};
  const stewardPubs = {};
  for (const sid of stewardIds) {
    const kp = generateEd25519Keypair();
    stewardKeypairs[sid] = kp;
    stewardPubs[sid] = kp.publicKeyHex;
  }
  const charterKp = generateEd25519Keypair();

  const genesisOp = createSignedCharterOp({
    seq: 0,
    type: 'GENESIS',
    payload: {
      commonwealthName,
      charterPub: charterKp.publicKeyHex,
      threshold,
      stewards: stewardPubs
    },
    signers: stewardIds.map((sid) => ({
      stewardId: sid,
      seedHex: stewardKeypairs[sid].seedHex
    }))
  });

  const forkAdmitOps = [];
  let forkedFromCharterPub = null;
  if (sourceLedger) {
    const sourceSnap = sourceLedger.snapshot();
    forkedFromCharterPub = sourceSnap.charterPub;
    const activeMembers = Object.values(sourceSnap.members || {})
      .filter((m) => m && m.active === true)
      .sort((a, b) => (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0));
    const forkSigners = stewardIds.slice(0, threshold).map((sid) => ({
      stewardId: sid,
      seedHex: stewardKeypairs[sid].seedHex
    }));
    for (let i = 0; i < activeMembers.length; i += 1) {
      const m = activeMembers[i];
      forkAdmitOps.push(
        createSignedCharterOp({
          seq: i + 1,
          type: 'ADMIT_MEMBER',
          payload: {
            memberId: m.memberId,
            label: m.label,
            ed25519Pub: m.ed25519Pub,
            x25519Pub: m.x25519Pub,
            scopes: Array.isArray(m.scopes) ? m.scopes : []
          },
          signers: forkSigners
        })
      );
    }
  }

  const entries = [genesisOp, ...forkAdmitOps];
  const ledger = CharterLedger.fromEntries(entries);
  const contactBundle = createContactBundle({
    commonwealthId: commonwealthName,
    charterPubHex: charterKp.publicKeyHex,
    bootstrapEndpoints,
    blindRelayEndpoints: [],
    stewardFeeds: {},
    signerPrivDerHex: stewardKeypairs['steward-a'].privateKeyDerHex,
    signerPubHex: stewardKeypairs['steward-a'].publicKeyHex
  });

  await ensurePrivateDir(dir);
  const stewardsSubdir = path.join(dir, 'stewards');
  await ensurePrivateDir(stewardsSubdir);

  for (const sid of stewardIds) {
    const kp = stewardKeypairs[sid];
    await writeJsonFile(
      path.join(stewardsSubdir, `${sid}.json`),
      {
        stewardId: sid,
        publicKeyHex: kp.publicKeyHex,
        seedHex: kp.seedHex,
        privateKeyDerHex: kp.privateKeyDerHex,
        publicKeyDerHex: kp.publicKeyDerHex,
        charterPub: charterKp.publicKeyHex
      },
      0o600
    );
  }

  await writeJsonFile(
    path.join(stewardsSubdir, 'charter.json'),
    {
      commonwealthName,
      charterPub: charterKp.publicKeyHex,
      seedHex: charterKp.seedHex,
      privateKeyDerHex: charterKp.privateKeyDerHex,
      publicKeyDerHex: charterKp.publicKeyDerHex
    },
    0o600
  );

  const ledgerPath = path.join(dir, 'charter-ledger.json');
  await writeJsonFile(
    ledgerPath,
    {
      version: 1,
      entries,
      snapshot: ledger.snapshot()
    },
    0o600
  );

  const contactBundlePath = path.join(dir, 'contact-bundle.json');
  await writeJsonFile(contactBundlePath, contactBundle, 0o644);

  const result = {
    ok: true,
    dir,
    commonwealthName,
    charterPub: charterKp.publicKeyHex,
    stewards: stewardPubs,
    threshold,
    bootstrapEndpoints,
    ledgerPath,
    contactBundlePath,
    forkedFromCharterPub,
    forkedMembersCount: forkAdmitOps.length
  };

  const textLines = [
    `Initialized ${threshold}-of-${stewardCount} steward charter for "${commonwealthName}" in ${dir}`,
    `Charter public key: ${charterKp.publicKeyHex}`,
    `Bootstrap endpoints: ${bootstrapEndpoints.join(', ')}`,
    `Ledger: ${ledgerPath}`,
    `Contact bundle: ${contactBundlePath}`
  ];
  if (sourceLedger) {
    textLines.push(`Forked active members carried over: ${forkAdmitOps.length}`);
  }

  emitOutput(io, asJson, result, textLines);
  return 0;
}

async function handleInvite(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      dir: { type: 'string' },
      steward: { type: 'string' },
      bootstrap: { type: 'string' },
      ttl: { type: 'string' },
      hint: { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const dir = path.resolve(requireStringOption(values, 'dir'));

  const { ledger } = await loadLedgerFile(dir);
  const activeStewards = ledger.getActiveStewards();
  const activeStewardIds = Object.keys(activeStewards);
  let stewardId;
  if (typeof values.steward === 'string' && values.steward.trim().length > 0) {
    stewardId = values.steward.trim();
  } else if (activeStewardIds.length === 1) {
    stewardId = activeStewardIds[0];
  } else {
    throw new CliUsageError('Missing required option --steward (multiple active stewards exist)');
  }
  if (!activeStewards[stewardId]) {
    throw new CliUsageError(`Steward "${stewardId}" is not an active steward in ${dir}`);
  }

  const stewardSecretPath = path.join(dir, 'stewards', `${stewardId}.json`);
  const stewardSecret = await readJsonFile(stewardSecretPath, stewardSecretPath);
  if (stewardSecret.publicKeyHex !== activeStewards[stewardId]) {
    throw new CliUsageError(`Steward secret key for "${stewardId}" does not match active ledger`);
  }

  let operators = [];
  if (values.bootstrap !== undefined) {
    operators = parseBootstrapList(values.bootstrap);
  } else {
    try {
      const bundle = await readJsonFile(path.join(dir, 'contact-bundle.json'));
      if (Array.isArray(bundle.bootstrapEndpoints)) {
        operators = bundle.bootstrapEndpoints;
      }
    } catch {
      operators = [];
    }
  }

  const ttlSeconds = values.ttl !== undefined ? Number(values.ttl) : 86400;
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new CliUsageError('--ttl must be a positive number of seconds');
  }

  const code = createInvitePacket({
    charterPub: ledger.snapshot().charterPub,
    issuerStewardId: stewardId,
    issuerSeedHex: stewardSecret.seedHex,
    operators,
    ttlSeconds,
    recipientHint: values.hint || null
  });

  const decoded = decodeAndVerifyInvite(code, { trustedStewardPubs: activeStewards });
  const result = {
    ok: true,
    code,
    expiresAt: decoded.expiresAt,
    issuerStewardId: stewardId
  };

  emitOutput(io, asJson, result, [
    `Invite issued by ${stewardId} (expiresAt=${decoded.expiresAt}):`,
    code
  ]);
  return 0;
}

async function handleOnboard(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      dir: { type: 'string' },
      label: { type: 'string' },
      invite: { type: 'string' },
      passphrase: { type: 'string' },
      'stewards-dir': { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const memberDir = path.resolve(requireStringOption(values, 'dir'));
  const label = requireStringOption(values, 'label');
  const invite = requireStringOption(values, 'invite');
  const passphrase = requireSecretOption(values, 'passphrase');
  const stewardsDir = values['stewards-dir'] ? path.resolve(values['stewards-dir']) : null;

  let decodedInvite;
  let ledgerCtx = null;
  let updatedEntries = null;

  if (stewardsDir) {
    ledgerCtx = await loadLedgerFile(stewardsDir);
    const snap = ledgerCtx.ledger.snapshot();
    decodedInvite = decodeAndVerifyInvite(invite, {
      trustedStewardPubs: ledgerCtx.ledger.getActiveStewards(),
      usedNonces: new Set(snap.usedInviteNonces)
    });
    if (decodedInvite.charterPub !== snap.charterPub) {
      throw new CliUsageError('Invite charterPub does not match stewards charter-ledger.json');
    }
  } else {
    const standalonePubs = extractStandaloneIssuerPub(invite);
    decodedInvite = decodeAndVerifyInvite(invite, {
      trustedStewardPubs: standalonePubs
    });
  }

  const identity = createMemberIdentity({ label });

  if (ledgerCtx) {
    const activeStewards = ledgerCtx.ledger.getActiveStewards();
    const attestor = await loadAttestingStewardSecret(
      stewardsDir,
      decodedInvite.issuerStewardId,
      activeStewards
    );
    const admitOp = createSignedCharterOp({
      seq: ledgerCtx.entries.length,
      type: 'ADMIT_MEMBER',
      payload: {
        memberId: identity.id,
        label: identity.label,
        ed25519Pub: identity.ed25519Pub,
        x25519Pub: identity.x25519Pub,
        inviteCode: invite,
        scopes: ['correspondence:send', 'public-state:write', 'publishing:write']
      },
      signers: [attestor]
    });
    ledgerCtx.ledger.applyEntry(admitOp);
    updatedEntries = [...ledgerCtx.entries, admitOp];
    await writeJsonFile(
      ledgerCtx.ledgerPath,
      {
        version: 1,
        entries: updatedEntries,
        snapshot: ledgerCtx.ledger.snapshot()
      },
      0o600
    );
  }

  const shares = splitSecretShamir(identity.masterSeedHex, 2, 3);
  const encryptedBundle = exportPortableIdentityBundle(identity, passphrase);
  const publicProfile = publicIdentityView(identity);

  await ensurePrivateDir(memberDir);

  const encryptedPath = path.join(memberDir, 'identity.encrypted.json');
  const publicProfilePath = path.join(memberDir, 'public-profile.json');
  const sharesSummaryPath = path.join(memberDir, 'shamir-shares.json');

  await writeJsonFile(encryptedPath, encryptedBundle, 0o600);
  await writeJsonFile(publicProfilePath, publicProfile, 0o644);
  await writeJsonFile(
    sharesSummaryPath,
    {
      memberId: identity.id,
      label: identity.label,
      threshold: 2,
      totalShares: 3,
      shares
    },
    0o600
  );

  const shareFiles = [];
  for (const share of shares) {
    const sharePath = path.join(memberDir, `shamir-share-${share.index}.json`);
    await writeJsonFile(
      sharePath,
      {
        ...share,
        memberId: identity.id,
        label: identity.label
      },
      0o600
    );
    shareFiles.push(sharePath);
  }

  if (Array.isArray(decodedInvite.operators) || decodedInvite.charterPub) {
    await writeJsonFile(
      path.join(memberDir, 'client-config.json'),
      {
        version: 1,
        commonwealthName: ledgerCtx ? ledgerCtx.ledger.snapshot().commonwealthName : 'The Pineroot Network',
        charterPubHex: decodedInvite.charterPub || null,
        charterFeedKeyHex: null,
        localDomain: 'pineroot.net',
        bootstrapEndpoints:
          Array.isArray(decodedInvite.operators) && decodedInvite.operators.length > 0
            ? decodedInvite.operators
            : ['127.0.0.1:49737'],
        knownPeers: [],
        watchedFeeds: {
          mailOutboxes: [],
          channelKeyOutboxes: [],
          gatewayFeeds: [],
          roomWriters: {},
          gitFeeds: []
        }
      },
      0o600
    );
  }

  if (ledgerCtx && updatedEntries) {
    await writeJsonFile(
      path.join(memberDir, 'charter-cache.json'),
      { entries: updatedEntries },
      0o600
    );
  }

  const result = {
    ok: true,
    id: identity.id,
    label: identity.label,
    ed25519Pub: identity.ed25519Pub,
    x25519Pub: identity.x25519Pub,
    memberDir,
    encryptedBundlePath: encryptedPath,
    publicProfilePath,
    sharesSummaryPath,
    shareFiles,
    admittedToLedger: Boolean(ledgerCtx),
    issuerStewardId: decodedInvite.issuerStewardId
  };

  emitOutput(io, asJson, result, [
    `Onboarded member "${identity.label}" (${identity.id}) in ${memberDir}`,
    `Ed25519 public key: ${identity.ed25519Pub}`,
    `Encrypted identity: ${encryptedPath}`,
    `Shamir 2-of-3 shares: ${shareFiles.join(', ')}`
  ]);
  return 0;
}

async function handleRecover(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      share1: { type: 'string' },
      share2: { type: 'string' },
      label: { type: 'string' },
      out: { type: 'string' },
      passphrase: { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const share1Path = path.resolve(requireStringOption(values, 'share1'));
  const share2Path = path.resolve(requireStringOption(values, 'share2'));
  const label = requireStringOption(values, 'label');
  const outDir = path.resolve(requireStringOption(values, 'out'));
  const passphrase = requireSecretOption(values, 'passphrase');

  const share1 = await readJsonFile(share1Path, 'share1');
  const share2 = await readJsonFile(share2Path, 'share2');

  const masterSeedBuf = combineSecretShamir([share1, share2]);
  const identity = createMemberIdentity({
    label,
    masterSeedHex: masterSeedBuf.toString('hex')
  });

  const encryptedBundle = exportPortableIdentityBundle(identity, passphrase);
  const publicProfile = publicIdentityView(identity);

  await ensurePrivateDir(outDir);
  const encryptedPath = path.join(outDir, 'identity.encrypted.json');
  const publicProfilePath = path.join(outDir, 'public-profile.json');
  await writeJsonFile(encryptedPath, encryptedBundle, 0o600);
  await writeJsonFile(publicProfilePath, publicProfile, 0o644);

  const result = {
    ok: true,
    id: identity.id,
    label: identity.label,
    ed25519Pub: identity.ed25519Pub,
    x25519Pub: identity.x25519Pub,
    outDir,
    encryptedBundlePath: encryptedPath,
    publicProfilePath
  };

  emitOutput(io, asJson, result, [
    `Recovered member identity "${identity.label}" (${identity.id}) into ${outDir}`,
    `Ed25519 public key: ${identity.ed25519Pub}`,
    `Encrypted identity: ${encryptedPath}`
  ]);
  return 0;
}

async function handleContactVerify(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      bundle: { type: 'string' },
      'expected-signer': { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const bundlePath = path.resolve(requireStringOption(values, 'bundle'));
  const bundle = await readJsonFile(bundlePath, 'contact-bundle');
  const expectedSigner = values['expected-signer'] ? values['expected-signer'].trim() : null;

  const verified = verifyContactBundle(bundle, expectedSigner);
  const result = {
    ok: true,
    ...verified
  };

  emitOutput(io, asJson, result, [
    `Contact bundle verified: ${verified.commonwealthId}`,
    `Charter public key: ${verified.charterPubHex}`,
    `Bootstrap endpoints: ${verified.bootstrapEndpoints.join(', ')}`
  ]);
  return 0;
}

async function handleBackup(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      source: { type: 'string' },
      out: { type: 'string' },
      passphrase: { type: 'string' },
      operator: { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const sourceDir = path.resolve(requireStringOption(values, 'source'));
  const outFile = path.resolve(requireStringOption(values, 'out'));
  const passphrase = requireSecretOption(values, 'passphrase');
  const operatorId = values.operator ? values.operator.trim() : 'operator-cli';

  const backupBuf = await createColdBackup({ sourceDir, passphrase, operatorId });
  await fs.mkdir(path.dirname(outFile), { recursive: true, mode: 0o700 });
  await fs.writeFile(outFile, backupBuf, { mode: 0o600 });
  await fs.chmod(outFile, 0o600);

  const result = {
    ok: true,
    sourceDir,
    outFile,
    operatorId,
    bytes: backupBuf.length
  };

  emitOutput(io, asJson, result, [
    `Encrypted cold backup created: ${outFile} (${backupBuf.length} bytes, operator=${operatorId})`
  ]);
  return 0;
}

async function handleRestore(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      in: { type: 'string' },
      target: { type: 'string' },
      passphrase: { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const inFile = path.resolve(requireStringOption(values, 'in'));
  const targetDir = path.resolve(requireStringOption(values, 'target'));
  const passphrase = requireSecretOption(values, 'passphrase');

  const backupBuffer = await fs.readFile(inFile);
  const summary = await restoreColdBackup({ backupBuffer, passphrase, targetDir });

  const result = {
    ok: true,
    ...summary
  };

  emitOutput(io, asJson, result, [
    `Cold backup restored to ${summary.targetDir} (${summary.fileCount} files, manifestSha256=${summary.manifestSha256})`
  ]);
  return 0;
}

async function handleRecordTest12(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      in: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const inFile = path.resolve(requireStringOption(values, 'in'));
  const outFile = path.resolve(requireStringOption(values, 'out'));

  const rawRecord = await readJsonFile(inFile, 'Test 12 input');
  const sanitized = validateAndNormalizeUsabilityRecord(rawRecord);
  await writeJsonFile(outFile, sanitized, 0o644);

  const result = {
    ok: true,
    outFile,
    participantAlias: sanitized.participantAlias,
    profile: sanitized.profile,
    elapsedSeconds: sanitized.elapsedSeconds,
    unassistedCompletion: sanitized.unassistedCompletion,
    recordSha256: sanitized.recordSha256
  };

  emitOutput(io, asJson, result, [
    `Test 12 observation validated and written to ${outFile}`,
    `Participant: ${sanitized.participantAlias} (${sanitized.profile}), elapsed=${sanitized.elapsedSeconds}s, unassisted=${sanitized.unassistedCompletion}`
  ]);
  return 0;
}

async function handleDrills(args, io, globalJson) {
  const { values } = parseArgs({
    args,
    allowPositionals: false,
    strict: true,
    options: {
      json: { type: 'boolean', default: false }
    }
  });
  const asJson = Boolean(globalJson || values.json);
  const summary = await runAllFourDrills();

  const lines = [
    `Drills 1-4 overall: ${summary.allPassed ? 'PASS' : 'FAIL'}`,
    `  Drill 1 (Founder decommissioning): ${summary.drills.drill1.passed ? 'PASS' : 'FAIL'}`,
    `  Drill 2 (Device loss & continuity): ${summary.drills.drill2.passed ? 'PASS' : 'FAIL'}`,
    `  Drill 3 (Blind mirror & revocation): ${summary.drills.drill3.passed ? 'PASS' : 'FAIL'}`,
    `  Drill 4 (Signed app & cold backup): ${summary.drills.drill4.passed ? 'PASS' : 'FAIL'}`
  ];

  emitOutput(io, asJson, { ok: summary.allPassed, ...summary }, lines);
  return summary.allPassed ? 0 : 1;
}

const COMMAND_HANDLERS = {
  'init-stewards': handleInitStewards,
  invite: handleInvite,
  onboard: handleOnboard,
  recover: handleRecover,
  'contact-verify': handleContactVerify,
  backup: handleBackup,
  restore: handleRestore,
  'record-test12': handleRecordTest12,
  drills: handleDrills,
  status: handleStatus,
  peer: handlePeer,
  room: handleRoom,
  mail: handleMail,
  git: handleGit,
  app: handleApp
};

async function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const argsList = Array.isArray(argv) ? [...argv] : [];
  const globalJson = argsList.includes('--json');

  if (argsList.length === 0) {
    io.stderr.write(`${HELP_TEXT}\n`);
    return 1;
  }

  if (argsList[0] === '--help' || argsList[0] === '-h' || argsList[0] === 'help') {
    io.stdout.write(HELP_TEXT);
    return 0;
  }

  let subcommand = null;
  const subArgs = [];
  for (const token of argsList) {
    if (subcommand === null && !token.startsWith('-')) {
      subcommand = token;
    } else {
      subArgs.push(token);
    }
  }

  if (subArgs.includes('--help') || subArgs.includes('-h')) {
    io.stdout.write(HELP_TEXT);
    return 0;
  }

  const handler = subcommand ? COMMAND_HANDLERS[subcommand] : null;
  if (!handler) {
    const errMsg = `Unknown command: ${subcommand || '(none)'}`;
    if (globalJson) {
      io.stderr.write(`${JSON.stringify({ ok: false, error: { code: 'UNKNOWN_COMMAND', message: errMsg } })}\n`);
    } else {
      io.stderr.write(`Error: ${errMsg}\n${HELP_TEXT}\n`);
    }
    return 1;
  }

  try {
    return await handler(subArgs, io, globalJson);
  } catch (err) {
    const code = err && err.code ? err.code : 'CLI_ERROR';
    const message = err && err.message ? err.message : String(err);
    if (globalJson) {
      io.stderr.write(
        `${JSON.stringify({ ok: false, error: { code, name: err.name || 'Error', message } })}\n`
      );
    } else {
      io.stderr.write(`Error [${code}]: ${message}\n`);
    }
    return 1;
  }
}

if (require.main === module) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`Fatal error: ${err && err.message ? err.message : String(err)}\n`);
      process.exitCode = 1;
    });
}

module.exports = {
  CliUsageError,
  runCli
};
