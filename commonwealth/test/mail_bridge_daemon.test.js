'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { mkdtemp, readdir, readFile, rm, stat, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const {
  createMemberIdentity,
  exportPortableIdentityBundle,
  generateEd25519Keypair,
  createSignedCharterOp
} = require('../packages/charter');
const { BootstrapNode } = require('../packages/mesh');
const { CommonwealthRuntime } = require('../packages/sdk');
const { EXTERNAL_INDICATOR } = require('../services/mail');
const { BridgePolicyError, BridgeVerificationError } = require('../bridges/errors');
const {
  signResendWebhookPayload,
  createSignedOutboundRelayRequest,
  sendOutboundRelayRequest
} = require('../bridges/resend/resend_mail_bridge');
const { parseMailBridgeConfig } = require('../cli/mail_bridge_daemon');
const { MemberClientSession } = require('../client/session');

const DAEMON_PATH = resolve(__dirname, '../cli/mail_bridge_daemon.js');

async function walkFiles(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function spawnMailBridge(args, envOverrides = {}) {
  const child = spawn(process.execPath, [DAEMON_PATH, ...args], {
    env: { ...process.env, ...envOverrides },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdoutAll = '';
  let stderr = '';
  const stdoutEvents = [];

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const readyPromise = new Promise((resolveReady, rejectReady) => {
    let buffer = '';
    const timer = setTimeout(() => {
      rejectReady(new Error(`Timed out waiting for mail_bridge_ready. stderr: ${stderr}`));
    }, 20000);

    const onExit = (code, signal) => {
      clearTimeout(timer);
      rejectReady(
        new Error(`Mail bridge exited before ready (code=${code}, signal=${signal}). stderr: ${stderr}`)
      );
    };

    child.once('exit', onExit);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutAll += chunk;
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          stdoutEvents.push(parsed);
          if (parsed && parsed.event === 'mail_bridge_ready') {
            clearTimeout(timer);
            child.removeListener('exit', onExit);
            resolveReady(parsed);
          }
        } catch {
          // Ignore non-JSON lines
        }
      }
    });
  });

  const stop = () =>
    new Promise((resolveExit, rejectExit) => {
      if (child.exitCode !== null) {
        resolveExit({ code: child.exitCode, signal: child.signalCode });
        return;
      }
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        rejectExit(new Error(`Timed out waiting for clean SIGTERM exit. stderr: ${stderr}`));
      }, 10000);

      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        resolveExit({ code, signal });
      });
      child.kill('SIGTERM');
    });

  return {
    child,
    readyPromise,
    stop,
    getStdout: () => stdoutAll,
    getStdoutEvents: () => stdoutEvents,
    getStderr: () => stderr
  };
}

test('mail_bridge_daemon --help prints usage and exits 0', async () => {
  const res = await new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [DAEMON_PATH, '--help'], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => {
      stdout += c;
    });
    child.stderr.on('data', (c) => {
      stderr += c;
    });
    child.on('error', rejectRun);
    child.on('exit', (code) => resolveRun({ code, stdout, stderr }));
  });

  assert.equal(res.code, 0, res.stderr);
  assert.match(res.stdout, /--receiving-api-key-file/);
  assert.match(res.stdout, /--send-api-key-file/);
  assert.match(res.stdout, /--webhook-secret-file/);
  assert.match(res.stdout, /--enable-outbound-relay/);
  assert.match(res.stdout, /--outbound-path/);
  assert.match(res.stdout, /--outbound-rate-limit/);
});

test('parseMailBridgeConfig parses outbound relay flags and env defaults safely', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'cw-mail-bridge-cfg-'));
  try {
    const receivingKeyFile = join(workDir, 'recv.key');
    const sendKeyFile = join(workDir, 'send.key');
    const webhookSecretFile = join(workDir, 'wh.sec');
    await writeFile(receivingKeyFile, 're_recv_1\n');
    await writeFile(sendKeyFile, 're_send_2\n');
    await writeFile(webhookSecretFile, `whsec_${crypto.randomBytes(32).toString('base64')}\n`);

    const feedHex = 'a'.repeat(64);
    const defaultCfg = parseMailBridgeConfig(
      [
        '--bootstrap',
        '127.0.0.1:49737',
        '--charter-feed',
        feedHex,
        '--receiving-api-key-file',
        receivingKeyFile,
        '--webhook-secret-file',
        webhookSecretFile
      ],
      {}
    );
    assert.equal(defaultCfg.enableOutboundRelay, false);
    assert.equal(defaultCfg.outboundPath, '/v1/outbound');
    assert.equal(defaultCfg.outboundRateLimitPerHour, 20);
    assert.equal(defaultCfg.sendApiKey, 're_recv_1');

    const envCfg = parseMailBridgeConfig([], {
      CW_BOOTSTRAP: '127.0.0.1:49737',
      CW_CHARTER_FEED_KEY: feedHex,
      CW_RESEND_RECEIVING_API_KEY: 're_recv_env',
      CW_RESEND_SEND_API_KEY_FILE: sendKeyFile,
      CW_RESEND_WEBHOOK_SECRET_FILE: webhookSecretFile,
      CW_ENABLE_OUTBOUND_RELAY: 'true',
      CW_OUTBOUND_PATH: '/custom/outbound',
      CW_OUTBOUND_RATE_LIMIT_PER_HOUR: '42'
    });
    assert.equal(envCfg.enableOutboundRelay, true);
    assert.equal(envCfg.outboundPath, '/custom/outbound');
    assert.equal(envCfg.outboundRateLimitPerHour, 42);
    assert.equal(envCfg.sendApiKey, 're_send_2');

    const cliCfg = parseMailBridgeConfig(
      [
        '--bootstrap',
        '127.0.0.1:49737',
        '--charter-feed',
        feedHex,
        '--receiving-api-key-file',
        receivingKeyFile,
        '--send-api-key-file',
        sendKeyFile,
        '--webhook-secret-file',
        webhookSecretFile,
        '--enable-outbound-relay',
        '--outbound-path',
        '/relay/send',
        '--outbound-rate-limit',
        '7'
      ],
      {}
    );
    assert.equal(cliCfg.enableOutboundRelay, true);
    assert.equal(cliCfg.outboundPath, '/relay/send');
    assert.equal(cliCfg.outboundRateLimitPerHour, 7);
    assert.equal(cliCfg.sendApiKey, 're_send_2');
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test('mail_bridge_daemon enforces zero-plaintext at rest and delivers verified external mail to adam', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'cw-mail-bridge-daemon-'));
  const founderDir = join(workDir, 'founder');
  const bridgeDataDir = join(workDir, 'bridge-data');
  const adamDir = join(workDir, 'member-adam');
  const bootstrap = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  await bootstrap.start();

  const secretBytes = crypto.randomBytes(32);
  const webhookSecret = `whsec_${secretBytes.toString('base64')}`;
  const receivingApiKey = 're_test_receiving_key_12345';
  const canaryBody = 'SECRET_PLAINTEXT_CANARY_99412';
  const canarySubject = 'SECRET_SUBJECT_CANARY_77310';
  const emailId = 'email_pineroot_99412';
  const externalSender = 'friend@example.org';

  const mockServer = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === `/emails/receiving/${emailId}`) {
      assert.equal(req.headers.authorization, `Bearer ${receivingApiKey}`);
      const payload = JSON.stringify({
        id: emailId,
        from: externalSender,
        to: ['adam@pineroot.net'],
        reply_to: [externalSender],
        subject: canarySubject,
        text: `Hello Adam,\n\n${canaryBody}\n`,
        message_id: '<msg-99412@example.org>',
        created_at: '2026-12-09T08:00:00.000Z',
        authentication: {
          spf: 'pass',
          dkim: 'pass',
          dmarc: 'pass'
        }
      });
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      });
      res.end(payload);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolveListen) => mockServer.listen(0, '127.0.0.1', resolveListen));
  const mockAddr = mockServer.address();
  const mockApiBaseUrl = `http://127.0.0.1:${mockAddr.port}`;

  let founderRuntime = null;
  let daemon = null;
  let adamSession = null;

  t.after(async () => {
    if (adamSession) await adamSession.close().catch(() => {});
    if (daemon) await daemon.stop().catch(() => {});
    if (founderRuntime) await founderRuntime.close().catch(() => {});
    await new Promise((r) => mockServer.close(() => r()));
    await bootstrap.close().catch(() => {});
    await rm(workDir, { recursive: true, force: true });
  });

  // 1. Set up founder charter Hypercore feed admitting adam
  const adamIdentity = createMemberIdentity({ label: 'adam' });
  const adamPassphrase = 'adam-pineroot-passphrase';
  const steward = generateEd25519Keypair();

  founderRuntime = new CommonwealthRuntime({
    nodeId: 'founder-node',
    storageDir: founderDir,
    bootstrap: [bootstrap.endpoint]
  });
  await founderRuntime.start();

  const genesis = await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 0,
      timestamp: 1000,
      type: 'GENESIS',
      payload: {
        commonwealthName: 'The Pineroot Network',
        threshold: 1,
        stewards: { s1: steward.publicKeyHex }
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );

  await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 1,
      timestamp: 1001,
      type: 'ADMIT_MEMBER',
      payload: {
        memberId: adamIdentity.id,
        label: adamIdentity.label,
        ed25519Pub: adamIdentity.ed25519Pub,
        x25519Pub: adamIdentity.x25519Pub,
        scopes: ['publishing:write']
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );

  // 2. Write secret files and spawn mail_bridge_daemon.js
  const receivingKeyFile = join(workDir, 'receiving.key');
  const webhookSecretFile = join(workDir, 'webhook.secret');
  await writeFile(receivingKeyFile, `${receivingApiKey}\n`, { mode: 0o600 });
  await writeFile(webhookSecretFile, `${webhookSecret}\n`, { mode: 0o600 });

  daemon = spawnMailBridge([
    '--data-dir',
    bridgeDataDir,
    '--domain',
    'pineroot.net',
    '--bootstrap',
    bootstrap.endpoint,
    '--charter-feed',
    genesis.charterFeedKeyHex,
    '--charter-pub',
    founderRuntime.charterLedger.snapshot().charterPub,
    '--bind-host',
    '127.0.0.1',
    '--webhook-port',
    '0',
    '--webhook-path',
    '/webhooks/resend',
    '--api-base-url',
    mockApiBaseUrl,
    '--receiving-api-key-file',
    receivingKeyFile,
    '--webhook-secret-file',
    webhookSecretFile
  ]);

  const ready = await daemon.readyPromise;
  assert.equal(ready.event, 'mail_bridge_ready');
  assert.equal(ready.domain, 'pineroot.net');
  assert.equal(ready.webhookPath, '/webhooks/resend');
  assert.equal(ready.outboundRelayEnabled, false);
  assert.equal(ready.outboundPath, null);
  assert.equal(ready.activeCharterMembers, 1);
  assert.match(ready.gatewayFeedKeyHex, /^[0-9a-f]{64}$/);
  assert.match(ready.gatewayEd25519Pub, /^[0-9a-f]{64}$/);
  assert.match(ready.webhookEndpoint, /^http:\/\/127\.0\.0\.1:\d+\/webhooks\/resend$/);

  const webhookBaseUrl = new URL(ready.webhookEndpoint).origin;
  const disabledHealth = await (await fetch(`${webhookBaseUrl}/healthz`)).json();
  assert.equal(disabledHealth.outboundRelayEnabled, false);
  assert.equal(disabledHealth.outboundPath, null);

  const disabledOutboundResp = await fetch(`${webhookBaseUrl}/v1/outbound`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
  assert.equal(disabledOutboundResp.status, 404);

  const identityStat = await stat(join(bridgeDataDir, 'bridge-identity.json'));
  assert.equal(identityStat.mode & 0o777, 0o600);

  const gatewayInfoStat = await stat(join(bridgeDataDir, 'gateway-info.json'));
  assert.equal(gatewayInfoStat.mode & 0o777, 0o644);
  const gatewayInfo = JSON.parse(await readFile(join(bridgeDataDir, 'gateway-info.json'), 'utf8'));
  assert.equal(gatewayInfo.gatewayFeedKeyHex, ready.gatewayFeedKeyHex);
  assert.equal(gatewayInfo.gatewayEd25519Pub, ready.gatewayEd25519Pub);
  assert.equal(gatewayInfo.outboundRelayEnabled, false);
  assert.equal(gatewayInfo.outboundPath, null);

  // 3. Post Svix-signed email.received webhook
  const webhookBody = JSON.stringify({
    type: 'email.received',
    created_at: '2026-12-09T08:00:00.000Z',
    data: { email_id: emailId }
  });
  const svixHeaders = signResendWebhookPayload({
    rawBody: webhookBody,
    webhookSecret
  });

  const webhookResp = await fetch(ready.webhookEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...svixHeaders
    },
    body: webhookBody
  });
  assert.equal(webhookResp.status, 200);
  const webhookJson = await webhookResp.json();
  assert.equal(webhookJson.ok, true);
  assert.equal(webhookJson.handled, true);
  assert.equal(webhookJson.duplicate, false);
  assert.equal(webhookJson.deliveredCount, 1);
  assert.equal(webhookJson.gatewayFeedKeyHex, ready.gatewayFeedKeyHex);

  // Check structured stdout never logs subject, body, from, or to
  const stdoutText = daemon.getStdout();
  assert.equal(stdoutText.includes(canaryBody), false);
  assert.equal(stdoutText.includes(canarySubject), false);
  assert.equal(stdoutText.includes(externalSender), false);
  assert.equal(stdoutText.includes('adam@pineroot.net'), false);
  const processedEvent = daemon
    .getStdoutEvents()
    .find((ev) => ev && ev.event === 'inbound_mail_processed');
  assert.ok(processedEvent);
  assert.equal(processedEvent.emailId, emailId);
  assert.equal(processedEvent.deliveredCount, 1);
  assert.equal(processedEvent.duplicate, false);

  // 4. Scan EVERY file under bridgeDataDir on disk: zero-plaintext-at-rest!
  const diskFiles = await walkFiles(bridgeDataDir);
  assert.ok(diskFiles.length > 0);
  const bodyNeedle = Buffer.from(canaryBody, 'utf8');
  const subjectNeedle = Buffer.from(canarySubject, 'utf8');
  for (const filePath of diskFiles) {
    const content = await readFile(filePath);
    assert.equal(
      content.includes(bodyNeedle),
      false,
      `Plaintext body canary leaked to disk in ${filePath}`
    );
    assert.equal(
      content.includes(subjectNeedle),
      false,
      `Plaintext subject canary leaked to disk in ${filePath}`
    );
  }

  // 5. Open MemberClientSession for adam and sync encrypted gateway mail
  await writeFile(
    join(adamDir, 'identity.encrypted.json'),
    JSON.stringify(exportPortableIdentityBundle(adamIdentity, adamPassphrase), null, 2),
    { mode: 0o600 }
  ).catch(async (err) => {
    if (err && err.code === 'ENOENT') {
      const { mkdir } = require('node:fs/promises');
      await mkdir(adamDir, { recursive: true, mode: 0o700 });
      await writeFile(
        join(adamDir, 'identity.encrypted.json'),
        JSON.stringify(exportPortableIdentityBundle(adamIdentity, adamPassphrase), null, 2),
        { mode: 0o600 }
      );
      return;
    }
    throw err;
  });

  adamSession = await MemberClientSession.open({
    memberDir: adamDir,
    passphrase: adamPassphrase,
    bootstrap: [bootstrap.endpoint],
    charterFeedKeyHex: genesis.charterFeedKeyHex,
    gatewayFeedKeys: [ready.gatewayFeedKeyHex],
    trustedGatewayEd25519Pubs: [ready.gatewayEd25519Pub]
  });

  const synced = await adamSession.syncMail({ minBlocks: 1 });
  assert.equal(synced.inbox.length, 1);
  const msg = synced.inbox[0];
  assert.equal(msg.confidentialityIndicator, EXTERNAL_INDICATOR);
  assert.equal(msg.confidentialityIndicator, '[EXTERNAL-UNENCRYPTED-GATEWAY]');
  assert.equal(msg.externalFrom, externalSender);
  assert.equal(msg.subject, canarySubject);
  assert.ok(msg.body.includes(canaryBody));
  assert.deepEqual(msg.authentication, {
    spf: 'pass',
    dkim: 'pass',
    dmarc: 'pass'
  });

  const exitRes = await daemon.stop();
  daemon = null;
  assert.equal(exitRes.code, 0);
});

test('mail_bridge_daemon authenticated outbound relay enforces charter verification, rate limit, anti-spoof, replay and zero plaintext on disk', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'cw-mail-bridge-outbound-daemon-'));
  const founderDir = join(workDir, 'founder');
  const bridgeDataDir = join(workDir, 'bridge-data');
  const bootstrap = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  await bootstrap.start();

  const webhookSecret = `whsec_${crypto.randomBytes(32).toString('base64')}`;
  const receivingApiKey = 're_test_recv_only_111';
  const sendApiKey = 're_test_send_only_222';
  const canarySubject = 'DAEMON_OUTBOUND_SECRET_SUBJECT_512';
  const canaryBody = 'DAEMON_OUTBOUND_SECRET_BODY_908';
  const externalRecipient = 'outsider@example.org';
  const capturedSends = [];
  let emailSeq = 0;

  const mockServer = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/emails') {
      if (req.headers.authorization !== `Bearer ${sendApiKey}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Unauthorized' }));
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        emailSeq += 1;
        capturedSends.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        const payload = JSON.stringify({ id: `re_daemon_out_${emailSeq}` });
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        });
        res.end(payload);
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolveListen) => mockServer.listen(0, '127.0.0.1', resolveListen));
  const mockApiBaseUrl = `http://127.0.0.1:${mockServer.address().port}`;

  let founderRuntime = null;
  let daemon = null;

  t.after(async () => {
    if (daemon) await daemon.stop().catch(() => {});
    if (founderRuntime) await founderRuntime.close().catch(() => {});
    await new Promise((r) => mockServer.close(() => r()));
    await bootstrap.close().catch(() => {});
    await rm(workDir, { recursive: true, force: true });
  });

  const adamIdentity = createMemberIdentity({ label: 'adam' });
  const eveIdentity = createMemberIdentity({ label: 'eve' });
  const steward = generateEd25519Keypair();

  founderRuntime = new CommonwealthRuntime({
    nodeId: 'founder-outbound-daemon',
    storageDir: founderDir,
    bootstrap: [bootstrap.endpoint]
  });
  await founderRuntime.start();

  const genesis = await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 0,
      timestamp: 1000,
      type: 'GENESIS',
      payload: {
        commonwealthName: 'The Pineroot Network',
        threshold: 1,
        stewards: { s1: steward.publicKeyHex }
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );

  await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 1,
      timestamp: 1001,
      type: 'ADMIT_MEMBER',
      payload: {
        memberId: adamIdentity.id,
        label: adamIdentity.label,
        ed25519Pub: adamIdentity.ed25519Pub,
        x25519Pub: adamIdentity.x25519Pub,
        scopes: ['publishing:write']
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );

  const receivingKeyFile = join(workDir, 'receiving.key');
  const sendKeyFile = join(workDir, 'send.key');
  const webhookSecretFile = join(workDir, 'webhook.secret');
  await writeFile(receivingKeyFile, `${receivingApiKey}\n`, { mode: 0o600 });
  await writeFile(sendKeyFile, `${sendApiKey}\n`, { mode: 0o600 });
  await writeFile(webhookSecretFile, `${webhookSecret}\n`, { mode: 0o600 });

  daemon = spawnMailBridge([
    '--data-dir',
    bridgeDataDir,
    '--domain',
    'pineroot.net',
    '--bootstrap',
    bootstrap.endpoint,
    '--charter-feed',
    genesis.charterFeedKeyHex,
    '--charter-pub',
    founderRuntime.charterLedger.snapshot().charterPub,
    '--bind-host',
    '127.0.0.1',
    '--webhook-port',
    '0',
    '--enable-outbound-relay',
    '--outbound-path',
    '/v1/outbound',
    '--outbound-rate-limit',
    '2',
    '--api-base-url',
    mockApiBaseUrl,
    '--receiving-api-key-file',
    receivingKeyFile,
    '--send-api-key-file',
    sendKeyFile,
    '--webhook-secret-file',
    webhookSecretFile
  ]);

  const ready = await daemon.readyPromise;
  assert.equal(ready.outboundRelayEnabled, true);
  assert.equal(ready.outboundPath, '/v1/outbound');
  assert.match(ready.outboundEndpoint, /^http:\/\/127\.0\.0\.1:\d+\/v1\/outbound$/);

  const gatewayInfo = JSON.parse(await readFile(join(bridgeDataDir, 'gateway-info.json'), 'utf8'));
  assert.equal(gatewayInfo.outboundRelayEnabled, true);
  assert.equal(gatewayInfo.outboundPath, '/v1/outbound');

  const relayBaseUrl = new URL(ready.outboundEndpoint).origin;
  const healthJson = await (await fetch(`${relayBaseUrl}/healthz`)).json();
  assert.equal(healthJson.outboundRelayEnabled, true);
  assert.equal(healthJson.outboundPath, '/v1/outbound');

  const makeEnvelope = (id) => ({
    envelopeId: id,
    toExternalAddress: externalRecipient,
    subject: canarySubject,
    body: canaryBody,
    confidentialityIndicator: EXTERNAL_INDICATOR,
    queuedForTier3Gateway: true
  });

  // 1. Authenticated send succeeds using separate sendApiKey
  const req1 = createSignedOutboundRelayRequest({
    identity: adamIdentity,
    domain: 'pineroot.net',
    envelope: makeEnvelope('env-daemon-1')
  });
  const res1 = await sendOutboundRelayRequest({
    relayUrl: ready.outboundEndpoint,
    signedRequest: req1
  });
  assert.equal(res1.resendEmailId, 're_daemon_out_1');
  assert.equal(res1.from, 'adam@pineroot.net');
  assert.equal(res1.to, externalRecipient);
  assert.equal(capturedSends.length, 1);

  // Verify metadata-only stdout event and zero plaintext leaked to stdout
  const stdoutText = daemon.getStdout();
  assert.equal(stdoutText.includes(canarySubject), false);
  assert.equal(stdoutText.includes(canaryBody), false);
  assert.equal(stdoutText.includes(externalRecipient), false);
  assert.equal(stdoutText.includes('adam@pineroot.net'), false);
  const relayEv = daemon
    .getStdoutEvents()
    .find((ev) => ev && ev.event === 'outbound_mail_relayed' && ev.envelopeId === 'env-daemon-1');
  assert.ok(relayEv);
  assert.equal(relayEv.resendEmailId, 're_daemon_out_1');
  assert.equal(relayEv.memberId, adamIdentity.id);

  // 2. Replay rejection
  await assert.rejects(
    sendOutboundRelayRequest({
      relayUrl: ready.outboundEndpoint,
      signedRequest: req1
    }),
    (err) => err instanceof BridgeVerificationError && err.code === 'OUTBOUND_REPLAY_DETECTED'
  );

  // 3. Handle-spoofing rejection (403)
  const spoofReq = createSignedOutboundRelayRequest({
    identity: { ...adamIdentity, label: 'steward' },
    domain: 'pineroot.net',
    envelope: makeEnvelope('env-daemon-spoof')
  });
  await assert.rejects(
    sendOutboundRelayRequest({
      relayUrl: ready.outboundEndpoint,
      signedRequest: spoofReq
    }),
    (err) =>
      err instanceof BridgePolicyError &&
      err.code === 'FROM_HANDLE_MISMATCH' &&
      err.details &&
      err.details.status === 403
  );

  // 4. Rate limit enforcement (limit = 2 per hour)
  const req2 = createSignedOutboundRelayRequest({
    identity: adamIdentity,
    domain: 'pineroot.net',
    envelope: makeEnvelope('env-daemon-2')
  });
  const res2 = await sendOutboundRelayRequest({
    relayUrl: ready.outboundEndpoint,
    signedRequest: req2
  });
  assert.equal(res2.resendEmailId, 're_daemon_out_2');

  const req3 = createSignedOutboundRelayRequest({
    identity: adamIdentity,
    domain: 'pineroot.net',
    envelope: makeEnvelope('env-daemon-3')
  });
  await assert.rejects(
    sendOutboundRelayRequest({
      relayUrl: ready.outboundEndpoint,
      signedRequest: req3
    }),
    (err) =>
      err instanceof BridgePolicyError &&
      err.code === 'OUTBOUND_RATE_LIMIT_EXCEEDED' &&
      err.details &&
      err.details.status === 429
  );

  // 5. Dynamic charter sync: admit eve after daemon startup, relay succeeds, then revoke eve -> rejected
  await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 2,
      timestamp: 1002,
      type: 'ADMIT_MEMBER',
      payload: {
        memberId: eveIdentity.id,
        label: eveIdentity.label,
        ed25519Pub: eveIdentity.ed25519Pub,
        x25519Pub: eveIdentity.x25519Pub,
        scopes: ['publishing:write']
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );
  await new Promise((r) => setTimeout(r, 250));

  const eveReq1 = createSignedOutboundRelayRequest({
    identity: eveIdentity,
    domain: 'pineroot.net',
    envelope: makeEnvelope('env-daemon-eve-1')
  });
  const eveRes1 = await sendOutboundRelayRequest({
    relayUrl: ready.outboundEndpoint,
    signedRequest: eveReq1
  });
  assert.equal(eveRes1.resendEmailId, 're_daemon_out_3');
  assert.equal(eveRes1.from, 'eve@pineroot.net');

  await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 3,
      timestamp: 1003,
      type: 'REVOKE_MEMBERSHIP',
      payload: {
        memberId: eveIdentity.id,
        ruleCitation: 'Charter Section 4.2',
        evidenceDigest: 'sha256:0000',
        appealWindowSeconds: 86400,
        reasonSummary: 'Account closed on request'
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );
  await new Promise((r) => setTimeout(r, 250));

  const eveReq2 = createSignedOutboundRelayRequest({
    identity: eveIdentity,
    domain: 'pineroot.net',
    envelope: makeEnvelope('env-daemon-eve-2')
  });
  await assert.rejects(
    sendOutboundRelayRequest({
      relayUrl: ready.outboundEndpoint,
      signedRequest: eveReq2
    }),
    (err) => err instanceof BridgeVerificationError && err.code === 'MEMBER_NOT_ACTIVE'
  );

  // 6. Zero plaintext on disk across bridgeDataDir
  const diskFiles = await walkFiles(bridgeDataDir);
  assert.ok(diskFiles.length > 0);
  const bodyNeedle = Buffer.from(canaryBody, 'utf8');
  const subjectNeedle = Buffer.from(canarySubject, 'utf8');
  for (const filePath of diskFiles) {
    const content = await readFile(filePath);
    assert.equal(content.includes(bodyNeedle), false, `Plaintext body leaked in ${filePath}`);
    assert.equal(content.includes(subjectNeedle), false, `Plaintext subject leaked in ${filePath}`);
  }

  const exitRes = await daemon.stop();
  daemon = null;
  assert.equal(exitRes.code, 0);
});
