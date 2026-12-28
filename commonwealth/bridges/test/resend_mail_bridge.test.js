'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { mkdtemp, readdir, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const {
  createMemberIdentity,
  generateEd25519Keypair,
  createSignedCharterOp
} = require('../../packages/charter');
const { BootstrapNode, OperatorMeshNode } = require('../../packages/mesh');
const { CommonwealthRuntime } = require('../../packages/sdk');
const {
  MAIL_APP_ID,
  REQUIRED_MAIL_SCOPES,
  EXTERNAL_INDICATOR,
  EXTERNAL_GATEWAY_SCOPE,
  SilentDowngradeError,
  ExternalGatewayConsentError,
  MailService
} = require('../../services/mail');
const {
  BridgePolicyError,
  BridgeVerificationError,
  RESEND_BRIDGE_USER_AGENT,
  MAIL_OUTBOUND_RELAY_DOMAIN,
  DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR,
  decodeSvixSecret,
  verifyResendWebhookSignature,
  signResendWebhookPayload,
  extractEmailAddress,
  resolveCharterRecipients,
  stripHtmlToText,
  createSignedOutboundRelayRequest,
  sendOutboundRelayRequest,
  ResendMailBridge
} = require('..');

async function walkDirectoryFiles(dirPath) {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkDirectoryFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

async function scanDirectoryForSubstrings(dirPath, needles) {
  const files = await walkDirectoryFiles(dirPath);
  const hits = [];
  for (const filePath of files) {
    const buf = await readFile(filePath);
    for (const needle of needles) {
      if (buf.includes(Buffer.from(needle, 'utf8'))) {
        hits.push({ filePath, needle });
      }
    }
  }
  return { fileCount: files.length, hits };
}

async function setupCharterWithMembers(founderRuntime, memberIdentities) {
  const steward = generateEd25519Keypair();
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

  let seq = 1;
  for (const identity of memberIdentities) {
    await founderRuntime.applyCharterOp(
      createSignedCharterOp({
        seq,
        timestamp: 1000 + seq,
        type: 'ADMIT_MEMBER',
        payload: {
          memberId: identity.id,
          label: identity.label,
          ed25519Pub: identity.ed25519Pub,
          x25519Pub: identity.x25519Pub,
          scopes: ['publishing:write']
        },
        signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
      })
    );
    seq += 1;
  }

  return {
    charterFeedKeyHex: genesis.charterFeedKeyHex,
    totalOps: seq
  };
}

test('Svix HMAC-SHA256 webhook verification unit checks and secret/header validation', () => {
  const secretBytes = crypto.randomBytes(32);
  const webhookSecret = `whsec_${secretBytes.toString('base64')}`;
  const rawBody = JSON.stringify({
    type: 'email.received',
    created_at: '2026-12-09T05:00:00.000Z',
    data: { email_id: 'email_abc123' }
  });
  const nowSeconds = 1796792400;

  assert.deepEqual(decodeSvixSecret(webhookSecret), secretBytes);
  assert.throws(
    () => decodeSvixSecret('not_whsec_secret'),
    (err) => err instanceof BridgeVerificationError && err.code === 'INVALID_WEBHOOK_SECRET'
  );
  assert.throws(
    () => decodeSvixSecret('whsec_!!!bad-base64!!!'),
    (err) => err instanceof BridgeVerificationError && err.code === 'INVALID_WEBHOOK_SECRET'
  );

  const signedHeaders = signResendWebhookPayload({
    rawBody,
    webhookSecret,
    svixId: 'msg_test_001',
    timestampSeconds: nowSeconds
  });

  // Valid signature plus multi-key rotation header and mixed header casing
  const rotatedHeaders = {
    'Svix-Id': signedHeaders['svix-id'],
    'Webhook-Timestamp': signedHeaders['svix-timestamp'],
    'Svix-Signature': `v1,${crypto.randomBytes(32).toString('base64')} ${signedHeaders['svix-signature']}`
  };
  const verified = verifyResendWebhookSignature({
    rawBody,
    headers: rotatedHeaders,
    webhookSecret,
    nowSeconds: nowSeconds + 45
  });
  assert.equal(verified.svixId, 'msg_test_001');
  assert.equal(verified.svixTimestamp, nowSeconds);
  assert.equal(verified.event.data.email_id, 'email_abc123');

  // Rejects pre-parsed JS object
  assert.throws(
    () =>
      verifyResendWebhookSignature({
        rawBody: JSON.parse(rawBody),
        headers: signedHeaders,
        webhookSecret,
        nowSeconds
      }),
    (err) => err instanceof BridgeVerificationError && err.code === 'WEBHOOK_RAW_BODY_REQUIRED'
  );

  // Rejects mutated whitespace in raw JSON
  assert.throws(
    () =>
      verifyResendWebhookSignature({
        rawBody: `${rawBody} `,
        headers: signedHeaders,
        webhookSecret,
        nowSeconds
      }),
    (err) => err instanceof BridgeVerificationError && err.code === 'WEBHOOK_SIGNATURE_INVALID'
  );

  // Rejects expired timestamp past 300s tolerance
  assert.throws(
    () =>
      verifyResendWebhookSignature({
        rawBody,
        headers: signedHeaders,
        webhookSecret,
        nowSeconds: nowSeconds + 301
      }),
    (err) => err instanceof BridgeVerificationError && err.code === 'WEBHOOK_TIMESTAMP_EXPIRED'
  );

  // Rejects missing headers
  assert.throws(
    () =>
      verifyResendWebhookSignature({
        rawBody,
        headers: { 'svix-id': 'msg_only' },
        webhookSecret,
        nowSeconds
      }),
    (err) => err instanceof BridgeVerificationError && err.code === 'WEBHOOK_HEADERS_MISSING'
  );

  // Rejects signed but invalid JSON body
  const badJsonBody = '{not valid json';
  const badJsonHeaders = signResendWebhookPayload({
    rawBody: badJsonBody,
    webhookSecret,
    timestampSeconds: nowSeconds
  });
  assert.throws(
    () =>
      verifyResendWebhookSignature({
        rawBody: badJsonBody,
        headers: badJsonHeaders,
        webhookSecret,
        nowSeconds
      }),
    (err) => err instanceof BridgeVerificationError && err.code === 'WEBHOOK_INVALID_JSON'
  );
});

test('Address extraction, charter recipient resolution and linear HTML text extraction', () => {
  assert.equal(extractEmailAddress('Alice <Alice+commits@Pineroot.Net>'), 'alice+commits@pineroot.net');
  assert.equal(extractEmailAddress('invalid-address'), '');

  const alice = createMemberIdentity({ label: 'Alice' });
  const dupeAlice = createMemberIdentity({ label: 'Alice' });
  const fakeLedger = {
    snapshot() {
      return {
        members: {
          [alice.id]: {
            memberId: alice.id,
            label: alice.label,
            ed25519Pub: alice.ed25519Pub,
            x25519Pub: alice.x25519Pub,
            active: true
          },
          [dupeAlice.id]: {
            memberId: dupeAlice.id,
            label: dupeAlice.label,
            ed25519Pub: dupeAlice.ed25519Pub,
            x25519Pub: dupeAlice.x25519Pub,
            active: true
          }
        }
      };
    }
  };

  assert.throws(
    () =>
      resolveCharterRecipients({
        charterLedger: fakeLedger,
        rawAddresses: ['alice@pineroot.net']
      }),
    (err) => err instanceof BridgePolicyError && err.code === 'AMBIGUOUS_RECIPIENT_HANDLE'
  );

  const extracted = stripHtmlToText(
    '<style>body{color:red}</style><p>Hello &amp; welcome</p><p>Line two<br>Line &lt;three&gt;</p>'
  );
  assert.equal(extracted, 'Hello & welcome\nLine two\nLine <three>');
});

test('End-to-end zero-plaintext-at-rest Resend bridge: inbound webhook, offline blind mirror sync and outbound send', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-resend-bridge-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });

  const receivingApiKey = 're_receive_test_key_901';
  const sendApiKey = 're_send_test_key_902';
  const webhookSecret = `whsec_${crypto.randomBytes(32).toString('base64')}`;

  const secretSubject = 'SecretGatewaySubject-77310';
  const secretBody = 'TopSecretExternalBody-99412';
  const receivedEmailId = 'email_inbound_77310';

  const mockReceivingRequests = [];
  const mockSendRequests = [];

  const mockResendServer = http.createServer((req, res) => {
    const auth = req.headers.authorization;
    const ua = req.headers['user-agent'];
    if (!ua) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Forbidden: missing User-Agent' }));
      return;
    }

    if (req.method === 'GET' && req.url === `/emails/receiving/${receivedEmailId}`) {
      if (auth !== `Bearer ${receivingApiKey}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Unauthorized' }));
        return;
      }
      mockReceivingRequests.push({ url: req.url, ua, auth });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: receivedEmailId,
          object: 'email',
          from: 'Outsider <outsider@example.org>',
          to: ['Alice <alice+commits@pineroot.net>'],
          cc: [],
          reply_to: ['reply@example.org'],
          subject: secretSubject,
          text: secretBody,
          html: `<p>${secretBody}</p>`,
          message_id: '<msg-1@example.org>',
          created_at: '2026-12-09T05:00:00.000Z',
          received_for: ['alice+commits@pineroot.net'],
          authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' },
          headers: {}
        })
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/emails') {
      if (auth !== `Bearer ${sendApiKey}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Unauthorized' }));
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        mockSendRequests.push({
          ua,
          auth,
          idempotencyKey: req.headers['idempotency-key'],
          body: parsed
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 're_outbound_5501' }));
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Not found' }));
  });

  let founderA;
  let operatorB;
  let bridgeMeshNode;
  let aliceNode;
  let webhookServer;

  try {
    await new Promise((resolve, reject) => {
      mockResendServer.once('error', reject);
      mockResendServer.listen(0, '127.0.0.1', resolve);
    });
    const mockResendPort = mockResendServer.address().port;
    const mockResendBaseUrl = `http://127.0.0.1:${mockResendPort}`;

    await bs.start();
    const bootstrap = [bs.bootstrapEntry];

    founderA = new CommonwealthRuntime({
      nodeId: 'founder-a',
      storageDir: join(root, 'founder-a'),
      bootstrap
    });
    operatorB = new CommonwealthRuntime({
      nodeId: 'operator-b',
      storageDir: join(root, 'operator-b'),
      bootstrap
    });
    bridgeMeshNode = new OperatorMeshNode({
      nodeId: 'mail-bridge-node',
      storageDir: join(root, 'bridge-node'),
      bootstrap
    });

    await Promise.all([founderA.start(), operatorB.start(), bridgeMeshNode.start()]);

    const alice = createMemberIdentity({ label: 'Alice' });
    const bob = createMemberIdentity({ label: 'Bob' });
    const { charterFeedKeyHex, totalOps } = await setupCharterWithMembers(founderA, [alice, bob]);

    await operatorB._meshNode.registerBlindMirror(charterFeedKeyHex);
    await operatorB._meshNode.waitForFeedLength(
      operatorB._meshNode.blindMirrorStore.mirrors.get(charterFeedKeyHex),
      totalOps
    );

    const bridge = new ResendMailBridge({
      meshNode: bridgeMeshNode,
      charterLedger: founderA.charterLedger,
      domain: 'pineroot.net',
      apiBaseUrl: mockResendBaseUrl,
      receivingApiKey,
      sendApiKey,
      webhookSecret,
      operatorMirrors: [operatorB]
    });
    await bridge.start();
    webhookServer = await bridge.startWebhookServer({ host: '127.0.0.1', port: 0 });

    const healthResp = await fetch(`http://127.0.0.1:${webhookServer.port}/healthz`);
    assert.equal(healthResp.status, 200);
    const healthJson = await healthResp.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.domain, 'pineroot.net');
    assert.equal(healthJson.gatewayFeedKeyHex, bridge.gatewayFeedKeyHex);
    assert.equal(healthJson.gatewayEd25519Pub, bridge.bridgeIdentity.ed25519Pub);
    assert.equal(healthJson.outboundRelayEnabled, false);
    assert.equal(healthJson.outboundPath, null);

    // Outbound relay endpoint returns 404 when disabled by default
    const disabledOutboundResp = await fetch(`http://127.0.0.1:${webhookServer.port}/v1/outbound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(disabledOutboundResp.status, 404);

    // Non-email.received events are acknowledged without fetching or appending
    const ignoredBody = JSON.stringify({ type: 'email.delivered', data: { email_id: 'other_1' } });
    const ignoredHeaders = signResendWebhookPayload({ rawBody: ignoredBody, webhookSecret });
    const ignoredResp = await fetch(webhookServer.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...ignoredHeaders },
      body: ignoredBody
    });
    assert.equal(ignoredResp.status, 200);
    const ignoredJson = await ignoredResp.json();
    assert.equal(ignoredJson.handled, false);
    assert.equal(ignoredJson.reason, 'ignored_event_type');

    // Deliver signed email.received webhook while aliceNode is offline
    const webhookBody = JSON.stringify({
      type: 'email.received',
      created_at: '2026-12-09T05:00:01.000Z',
      data: {
        email_id: receivedEmailId,
        from: 'Outsider <outsider@example.org>',
        to: ['Alice <alice+commits@pineroot.net>'],
        subject: secretSubject
      }
    });
    const webhookHeaders = signResendWebhookPayload({
      rawBody: webhookBody,
      webhookSecret,
      svixId: 'msg_inbound_77310'
    });

    const resp1 = await fetch(webhookServer.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...webhookHeaders },
      body: webhookBody
    });
    assert.equal(resp1.status, 200);
    const json1 = await resp1.json();
    assert.equal(json1.ok, true);
    assert.equal(json1.handled, true);
    assert.equal(json1.duplicate, false);
    assert.equal(json1.emailId, receivedEmailId);
    assert.equal(json1.deliveredCount, 1);
    assert.equal(json1.deliveries.length, 1);
    assert.equal(json1.deliveries[0].memberId, alice.id);
    assert.equal(JSON.stringify(json1).includes(secretBody), false);
    assert.equal(JSON.stringify(json1).includes(secretSubject), false);
    assert.equal(mockReceivingRequests.length, 1);
    assert.equal(mockReceivingRequests[0].ua, RESEND_BRIDGE_USER_AGENT);

    // Duplicate delivery of the same svix-id returns duplicate: true and appends zero new blocks
    const respDup = await fetch(webhookServer.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...webhookHeaders },
      body: webhookBody
    });
    assert.equal(respDup.status, 200);
    const jsonDup = await respDup.json();
    assert.equal(jsonDup.duplicate, true);
    assert.equal(bridge._outboxCore.length, 1);
    assert.equal(mockReceivingRequests.length, 1);

    // Zero-plaintext disk audit across both bridgeMeshNode and operatorB blind mirror
    const mirrorAuditBody = await operatorB._meshNode.inspectBlindMirrorDisk(
      bridge.gatewayFeedKeyHex,
      secretBody
    );
    const mirrorAuditSubject = await operatorB._meshNode.inspectBlindMirrorDisk(
      bridge.gatewayFeedKeyHex,
      secretSubject
    );
    assert.equal(mirrorAuditBody.containsPlaintext, false);
    assert.equal(mirrorAuditSubject.containsPlaintext, false);
    assert(mirrorAuditBody.totalBytes > 0);

    const bridgeDiskScan = await scanDirectoryForSubstrings(bridgeMeshNode.storageDir, [
      secretBody,
      secretSubject
    ]);
    assert(bridgeDiskScan.fileCount > 0);
    assert.deepEqual(bridgeDiskScan.hits, []);

    const mirrorDiskScan = await scanDirectoryForSubstrings(operatorB._meshNode.storageDir, [
      secretBody,
      secretSubject
    ]);
    assert(mirrorDiskScan.fileCount > 0);
    assert.deepEqual(mirrorDiskScan.hits, []);

    // Shut down bridge node before Alice comes online so Alice must sync from operatorB blind mirror
    await webhookServer.close();
    webhookServer = null;
    await bridgeMeshNode.close();
    bridgeMeshNode = null;

    // Alice comes online later
    aliceNode = new CommonwealthRuntime({
      nodeId: 'alice-node',
      storageDir: join(root, 'alice-node'),
      bootstrap
    });
    await aliceNode.start();
    aliceNode.registerLocalMember(alice);
    await aliceNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });

    aliceNode.authorizeApp({
      memberId: alice.id,
      appId: MAIL_APP_ID,
      scopes: [...REQUIRED_MAIL_SCOPES, 'event:subscribe'],
      approvedByUser: true
    });

    const aliceCtx = aliceNode.getAppContext(alice.id, MAIL_APP_ID);
    const aliceMail = new MailService(aliceCtx);

    // Without EXTERNAL_GATEWAY_SCOPE, syncExternalGatewayInbox rejects with ExternalGatewayConsentError
    await assert.rejects(
      aliceMail.syncExternalGatewayInbox({
        gatewayFeedKeys: [bridge.gatewayFeedKeyHex],
        trustedGatewayEd25519Pubs: [bridge.bridgeIdentity.ed25519Pub],
        minBlocks: 1
      }),
      (err) => err instanceof ExternalGatewayConsentError
    );

    aliceNode.authorizeApp({
      memberId: alice.id,
      appId: MAIL_APP_ID,
      scopes: [EXTERNAL_GATEWAY_SCOPE],
      approvedByUser: true
    });

    // Untrusted gateway signer throws SilentDowngradeError
    const rogueGateway = generateEd25519Keypair();
    await assert.rejects(
      aliceMail.syncExternalGatewayInbox({
        gatewayFeedKeys: [bridge.gatewayFeedKeyHex],
        trustedGatewayEd25519Pubs: [rogueGateway.publicKeyHex],
        minBlocks: 1
      }),
      (err) => err instanceof SilentDowngradeError && err.code === 'UNTRUSTED_EXTERNAL_GATEWAY_SIGNER'
    );

    const receivedEvents = [];
    aliceCtx.event.subscribe('mail:received', (ev) => receivedEvents.push(ev));

    const inbox = await aliceMail.syncExternalGatewayInbox({
      gatewayFeedKeys: [bridge.gatewayFeedKeyHex],
      trustedGatewayEd25519Pubs: [bridge.bridgeIdentity.ed25519Pub],
      minBlocks: 1
    });

    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].confidentialityIndicator, EXTERNAL_INDICATOR);
    assert.equal(inbox[0].externalFrom, 'Outsider <outsider@example.org>');
    assert.deepEqual(inbox[0].externalTo, ['Alice <alice+commits@pineroot.net>']);
    assert.deepEqual(inbox[0].externalReplyTo, ['reply@example.org']);
    assert.equal(inbox[0].rfcMessageId, '<msg-1@example.org>');
    assert.deepEqual(inbox[0].authentication, { spf: 'pass', dkim: 'pass', dmarc: 'pass' });
    assert.equal(inbox[0].subject, secretSubject);
    assert.equal(inbox[0].body, secretBody);
    assert.equal(inbox[0].senderEd25519Pub, bridge.bridgeIdentity.ed25519Pub);
    assert.equal(receivedEvents.length, 1);

    // Outbound internal-domain downgrade guards
    await assert.rejects(
      aliceMail.prepareExternalGatewayEnvelope({
        toExternalAddress: 'Bob <bob@pineroot.net>',
        subject: 'Must stay P2P',
        body: 'Do not send over SMTP',
        localDomain: 'pineroot.net',
        acknowledgeUnencryptedGateway: true
      }),
      (err) => err instanceof SilentDowngradeError
    );

    await assert.rejects(
      bridge.sendOutboundEnvelope({
        preparedEnvelope: {
          envelopeId: 'env-internal-blocked',
          toExternalAddress: 'bob@pineroot.net',
          subject: 'Blocked',
          body: 'Blocked',
          confidentialityIndicator: EXTERNAL_INDICATOR,
          queuedForTier3Gateway: true
        },
        fromHandle: 'alice'
      }),
      (err) => err instanceof BridgePolicyError && err.code === 'INTERNAL_DOMAIN_EXTERNAL_SEND_FORBIDDEN'
    );

    // Outbound send to external domain hits POST /emails with mandatory headers
    const prepared = await aliceMail.prepareExternalGatewayEnvelope({
      toExternalAddress: 'outsider@example.org',
      subject: 'Re: External Greeting',
      body: 'Reply from Pineroot member Alice',
      replyTo: 'alice@pineroot.net',
      inReplyTo: '<msg-1@example.org>',
      localDomain: 'pineroot.net',
      acknowledgeUnencryptedGateway: true
    });

    const sent = await bridge.sendOutboundEnvelope({
      preparedEnvelope: prepared,
      fromHandle: 'alice',
      fromDisplayName: 'Alice'
    });

    assert.equal(sent.resendEmailId, 're_outbound_5501');
    assert.equal(sent.envelopeId, prepared.envelopeId);
    assert.equal(sent.from, 'Alice <alice@pineroot.net>');
    assert.equal(sent.to, 'outsider@example.org');
    assert.equal(sent.confidentialityIndicator, EXTERNAL_INDICATOR);

    assert.equal(mockSendRequests.length, 1);
    assert.equal(mockSendRequests[0].ua, RESEND_BRIDGE_USER_AGENT);
    assert.equal(mockSendRequests[0].auth, `Bearer ${sendApiKey}`);
    assert.equal(mockSendRequests[0].idempotencyKey, `pineroot-mail/${prepared.envelopeId}`);
    assert.equal(mockSendRequests[0].body.from, 'Alice <alice@pineroot.net>');
    assert.deepEqual(mockSendRequests[0].body.to, ['outsider@example.org']);
    assert.deepEqual(mockSendRequests[0].body.reply_to, ['alice@pineroot.net']);
    assert.deepEqual(mockSendRequests[0].body.headers, { 'In-Reply-To': '<msg-1@example.org>' });
  } finally {
    if (webhookServer) await webhookServer.close().catch(() => {});
    if (aliceNode) await aliceNode.close().catch(() => {});
    if (bridgeMeshNode) await bridgeMeshNode.close().catch(() => {});
    if (operatorB) await operatorB.close().catch(() => {});
    if (founderA) await founderA.close().catch(() => {});
    await bs.close().catch(() => {});
    await new Promise((resolve) => mockResendServer.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

test('Authenticated outbound HTTP relay: verification, anti-spoofing, revocation, replay, rate limit and zero plaintext on disk', async () => {
  assert.equal(MAIL_OUTBOUND_RELAY_DOMAIN, 'cw:mail-outbound-relay:v1');
  assert.equal(DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR, 20);

  const root = await mkdtemp(join(tmpdir(), 'cw-resend-outbound-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  const sendApiKey = 're_send_phase2_key_001';
  const outboundSubject = 'OutboundSecretSubject-44120';
  const outboundBody = 'OutboundSecretBody-88321';
  const mockSendRequests = [];
  let sendCounter = 0;

  const mockResendServer = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/emails') {
      if (req.headers.authorization !== `Bearer ${sendApiKey}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Unauthorized' }));
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        sendCounter += 1;
        mockSendRequests.push({
          idempotencyKey: req.headers['idempotency-key'],
          body: JSON.parse(Buffer.concat(chunks).toString('utf8'))
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: `re_phase2_${sendCounter}` }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  let founderA;
  let bridgeMeshNode;
  let serverHandle;

  try {
    await new Promise((resolve, reject) => {
      mockResendServer.once('error', reject);
      mockResendServer.listen(0, '127.0.0.1', resolve);
    });
    const mockResendBaseUrl = `http://127.0.0.1:${mockResendServer.address().port}`;

    await bs.start();
    const bootstrap = [bs.bootstrapEntry];

    founderA = new CommonwealthRuntime({
      nodeId: 'founder-outbound',
      storageDir: join(root, 'founder'),
      bootstrap
    });
    bridgeMeshNode = new OperatorMeshNode({
      nodeId: 'bridge-outbound',
      storageDir: join(root, 'bridge'),
      bootstrap
    });
    await Promise.all([founderA.start(), bridgeMeshNode.start()]);

    const steward = generateEd25519Keypair();
    const alice = createMemberIdentity({ label: 'Alice' });
    const bob = createMemberIdentity({ label: 'Bob' });

    await founderA.applyCharterOp(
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
    await founderA.applyCharterOp(
      createSignedCharterOp({
        seq: 1,
        timestamp: 1001,
        type: 'ADMIT_MEMBER',
        payload: {
          memberId: alice.id,
          label: alice.label,
          ed25519Pub: alice.ed25519Pub,
          x25519Pub: alice.x25519Pub,
          scopes: ['publishing:write']
        },
        signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
      })
    );
    await founderA.applyCharterOp(
      createSignedCharterOp({
        seq: 2,
        timestamp: 1002,
        type: 'ADMIT_MEMBER',
        payload: {
          memberId: bob.id,
          label: bob.label,
          ed25519Pub: bob.ed25519Pub,
          x25519Pub: bob.x25519Pub,
          scopes: ['publishing:write']
        },
        signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
      })
    );

    const bridge = new ResendMailBridge({
      meshNode: bridgeMeshNode,
      charterLedger: founderA.charterLedger,
      domain: 'pineroot.net',
      apiBaseUrl: mockResendBaseUrl,
      sendApiKey,
      enableOutboundRelay: true,
      outboundRateLimitPerHour: 2
    });
    await bridge.start();
    serverHandle = await bridge.startWebhookServer({ host: '127.0.0.1', port: 0 });

    const baseRelayUrl = `http://127.0.0.1:${serverHandle.port}`;
    const healthJson = await (await fetch(`${baseRelayUrl}/healthz`)).json();
    assert.equal(healthJson.outboundRelayEnabled, true);
    assert.equal(healthJson.outboundPath, '/v1/outbound');

    const makeEnvelope = (id, overrides = {}) => ({
      envelopeId: id,
      toExternalAddress: 'partner@example.org',
      subject: outboundSubject,
      body: outboundBody,
      replyTo: 'alice@pineroot.net',
      inReplyTo: '<orig-1@example.org>',
      confidentialityIndicator: EXTERNAL_INDICATOR,
      queuedForTier3Gateway: true,
      ...overrides
    });

    // 1. Authenticated outbound relay succeeds (base URL automatically appends /v1/outbound)
    const req1 = createSignedOutboundRelayRequest({
      identity: alice,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-1'),
      fromDisplayName: 'Alice Example'
    });
    const res1 = await sendOutboundRelayRequest({
      relayUrl: baseRelayUrl,
      signedRequest: req1
    });
    assert.equal(res1.resendEmailId, 're_phase2_1');
    assert.equal(res1.envelopeId, 'env-p2-1');
    assert.equal(res1.from, 'Alice Example <alice@pineroot.net>');
    assert.equal(res1.to, 'partner@example.org');
    assert.equal(res1.confidentialityIndicator, EXTERNAL_INDICATOR);
    assert.equal(mockSendRequests.length, 1);
    assert.equal(mockSendRequests[0].idempotencyKey, 'pineroot-mail/env-p2-1');
    assert.equal(mockSendRequests[0].body.subject, outboundSubject);
    assert.equal(mockSendRequests[0].body.text, outboundBody);

    // 2. Replay of exact same signed request is rejected (401 OUTBOUND_REPLAY_DETECTED)
    await assert.rejects(
      sendOutboundRelayRequest({
        relayUrl: serverHandle.outboundUrl,
        signedRequest: req1
      }),
      (err) => err instanceof BridgeVerificationError && err.code === 'OUTBOUND_REPLAY_DETECTED'
    );

    // 3. Handle spoofing rejected (403 FROM_HANDLE_MISMATCH)
    const spoofedAlice = { ...alice, label: 'bob' };
    const spoofReq = createSignedOutboundRelayRequest({
      identity: spoofedAlice,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-spoof')
    });
    await assert.rejects(
      sendOutboundRelayRequest({
        relayUrl: serverHandle.outboundUrl,
        signedRequest: spoofReq
      }),
      (err) =>
        err instanceof BridgePolicyError &&
        err.code === 'FROM_HANDLE_MISMATCH' &&
        err.details &&
        err.details.status === 403
    );

    // 4. Expired timestamp rejected (401 OUTBOUND_TIMESTAMP_EXPIRED)
    const expiredReq = createSignedOutboundRelayRequest({
      identity: alice,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-expired'),
      now: Math.floor(Date.now() / 1000) - 600
    });
    await assert.rejects(
      sendOutboundRelayRequest({
        relayUrl: serverHandle.outboundUrl,
        signedRequest: expiredReq
      }),
      (err) => err instanceof BridgeVerificationError && err.code === 'OUTBOUND_TIMESTAMP_EXPIRED'
    );

    // 5. Missing unencrypted gateway consent rejected (422 EXTERNAL_CONSENT_REQUIRED)
    const noConsentReq = createSignedOutboundRelayRequest({
      identity: alice,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-noconsent', { queuedForTier3Gateway: false })
    });
    await assert.rejects(
      sendOutboundRelayRequest({
        relayUrl: serverHandle.outboundUrl,
        signedRequest: noConsentReq
      }),
      (err) =>
        err instanceof BridgePolicyError &&
        err.code === 'EXTERNAL_CONSENT_REQUIRED' &&
        err.details.status === 422
    );

    // 6. Invalid signature rejected (401 OUTBOUND_SIGNATURE_INVALID)
    const tamperedReq = createSignedOutboundRelayRequest({
      identity: alice,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-tamper')
    });
    tamperedReq.body = 'tampered';
    await assert.rejects(
      sendOutboundRelayRequest({
        relayUrl: serverHandle.outboundUrl,
        signedRequest: tamperedReq
      }),
      (err) => err instanceof BridgeVerificationError && err.code === 'OUTBOUND_SIGNATURE_INVALID'
    );

    // 7. Revoked member rejected (401 MEMBER_NOT_ACTIVE)
    await founderA.applyCharterOp(
      createSignedCharterOp({
        seq: 3,
        timestamp: 1003,
        type: 'REVOKE_MEMBERSHIP',
        payload: {
          memberId: bob.id,
          ruleCitation: 'Charter Section 4.2',
          evidenceDigest: 'sha256:0000',
          appealWindowSeconds: 86400,
          reasonSummary: 'Account closed on request'
        },
        signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
      })
    );
    const revokedReq = createSignedOutboundRelayRequest({
      identity: bob,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-revoked')
    });
    await assert.rejects(
      sendOutboundRelayRequest({
        relayUrl: serverHandle.outboundUrl,
        signedRequest: revokedReq
      }),
      (err) => err instanceof BridgeVerificationError && err.code === 'MEMBER_NOT_ACTIVE'
    );

    // 8. Rate limit enforcement: 2nd request succeeds, 3rd returns 429 OUTBOUND_RATE_LIMIT_EXCEEDED
    const req2 = createSignedOutboundRelayRequest({
      identity: alice,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-2')
    });
    const res2 = await sendOutboundRelayRequest({
      relayUrl: serverHandle.outboundUrl,
      signedRequest: req2
    });
    assert.equal(res2.resendEmailId, 're_phase2_2');

    const req3 = createSignedOutboundRelayRequest({
      identity: alice,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-3')
    });
    await assert.rejects(
      sendOutboundRelayRequest({
        relayUrl: serverHandle.outboundUrl,
        signedRequest: req3
      }),
      (err) =>
        err instanceof BridgePolicyError &&
        err.code === 'OUTBOUND_RATE_LIMIT_EXCEEDED' &&
        err.details &&
        err.details.status === 429
    );

    // Sliding window allows sending once 3600s have elapsed
    const futureNow = Math.floor(Date.now() / 1000) + 3601;
    const reqFuture = createSignedOutboundRelayRequest({
      identity: alice,
      domain: 'pineroot.net',
      envelope: makeEnvelope('env-p2-future'),
      now: futureNow
    });
    const resFuture = await bridge.handleAuthenticatedOutboundRelay(reqFuture, {
      nowSeconds: futureNow
    });
    assert.equal(resFuture.resendEmailId, 're_phase2_3');

    // 9. Zero plaintext written to disk in bridgeMeshNode storage
    const bridgeDiskScan = await scanDirectoryForSubstrings(bridgeMeshNode.storageDir, [
      outboundSubject,
      outboundBody
    ]);
    assert.deepEqual(bridgeDiskScan.hits, []);
  } finally {
    if (serverHandle) await serverHandle.close().catch(() => {});
    if (bridgeMeshNode) await bridgeMeshNode.close().catch(() => {});
    if (founderA) await founderA.close().catch(() => {});
    await bs.close().catch(() => {});
    await new Promise((resolve) => mockResendServer.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
