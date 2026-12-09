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
  decodeSvixSecret,
  verifyResendWebhookSignature,
  signResendWebhookPayload,
  extractEmailAddress,
  resolveCharterRecipients,
  stripHtmlToText,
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
