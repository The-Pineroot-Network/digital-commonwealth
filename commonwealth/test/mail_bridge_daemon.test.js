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
const { signResendWebhookPayload } = require('../bridges/resend/resend_mail_bridge');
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
  assert.match(res.stdout, /--webhook-secret-file/);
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
  assert.equal(ready.activeCharterMembers, 1);
  assert.match(ready.gatewayFeedKeyHex, /^[0-9a-f]{64}$/);
  assert.match(ready.gatewayEd25519Pub, /^[0-9a-f]{64}$/);
  assert.match(ready.webhookEndpoint, /^http:\/\/127\.0\.0\.1:\d+\/webhooks\/resend$/);

  const identityStat = await stat(join(bridgeDataDir, 'bridge-identity.json'));
  assert.equal(identityStat.mode & 0o777, 0o600);

  const gatewayInfoStat = await stat(join(bridgeDataDir, 'gateway-info.json'));
  assert.equal(gatewayInfoStat.mode & 0o777, 0o644);
  const gatewayInfo = JSON.parse(await readFile(join(bridgeDataDir, 'gateway-info.json'), 'utf8'));
  assert.equal(gatewayInfo.gatewayFeedKeyHex, ready.gatewayFeedKeyHex);
  assert.equal(gatewayInfo.gatewayEd25519Pub, ready.gatewayEd25519Pub);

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
