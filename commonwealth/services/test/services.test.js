'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const {
  createMemberIdentity,
  generateEd25519Keypair,
  createSignedCharterOp
} = require('../../packages/charter');
const { BootstrapNode } = require('../../packages/mesh');
const {
  CommonwealthRuntime,
  DecryptionError,
  UserConsentRequiredError
} = require('../../packages/sdk');
const {
  CHANNELS_APP_ID,
  REQUIRED_CHANNELS_SCOPES,
  ArchivePolicyError,
  ChannelsService,
  MAIL_APP_ID,
  REQUIRED_MAIL_SCOPES,
  INTERNAL_INDICATOR,
  EXTERNAL_INDICATOR,
  EXTERNAL_GATEWAY_SCOPE,
  SilentDowngradeError,
  ExternalGatewayConsentError,
  MailService,
  DEFAULT_MAX_INLINE_BUNDLE_BYTES,
  GIT_APP_ID,
  REQUIRED_GIT_SCOPES,
  GitExchangeError,
  GitExchangeService
} = require('..');

async function setupFoundingCharter(founderRuntime, memberIdentities) {
  const s1 = generateEd25519Keypair();
  const s2 = generateEd25519Keypair();
  const s3 = generateEd25519Keypair();

  const genesis = await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 0,
      timestamp: 1000,
      type: 'GENESIS',
      payload: {
        commonwealthName: 'Digital Commonwealth Services Test',
        threshold: 2,
        stewards: { s1: s1.publicKeyHex, s2: s2.publicKeyHex, s3: s3.publicKeyHex }
      },
      signers: [
        { stewardId: 's1', seedHex: s1.seedHex },
        { stewardId: 's2', seedHex: s2.seedHex }
      ]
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
        signers: [
          { stewardId: 's1', seedHex: s1.seedHex },
          { stewardId: 's3', seedHex: s3.seedHex }
        ]
      })
    );
    seq += 1;
  }

  return {
    charterFeedKeyHex: genesis.charterFeedKeyHex,
    totalOps: seq
  };
}

test('SDK Isolation Boundary: service modules contain zero forbidden mesh/Hypercore imports or _meshNode accesses', async () => {
  const serviceFiles = ['channels.js', 'mail.js', 'git_exchange.js', 'index.js'];
  const servicesDir = join(__dirname, '..');

  const forbiddenPatterns = [
    /hypercore/i,
    /hyperswarm/i,
    /hyperdht/i,
    /packages\/mesh/i,
    /_meshNode/
  ];

  const allowedRequireTargets = new Set([
    'node:crypto',
    'node:fs',
    'node:os',
    'node:path',
    'node:child_process',
    '../packages/sdk/errors',
    './channels',
    './mail',
    './git_exchange'
  ]);

  for (const fname of serviceFiles) {
    const src = await readFile(join(servicesDir, fname), 'utf8');
    for (const pattern of forbiddenPatterns) {
      assert.equal(
        pattern.test(src),
        false,
        `${fname} must not contain forbidden pattern ${pattern}`
      );
    }

    const requireMatches = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)];
    for (const match of requireMatches) {
      assert.equal(
        allowedRequireTargets.has(match[1]),
        true,
        `${fname} imports disallowed module "${match[1]}"`
      );
    }
  }
});

test('Tier 1.1 Commonwealth Channels: E2EE private room, blind mirror opacity, epoch key rotation and opt-in public archive guards', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-svc-channels-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });

  let founderA;
  let operatorB;
  let aliceNode;
  let bobNode;
  let carolNode;

  try {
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
    aliceNode = new CommonwealthRuntime({
      nodeId: 'alice-node',
      storageDir: join(root, 'alice-node'),
      bootstrap
    });
    bobNode = new CommonwealthRuntime({
      nodeId: 'bob-node',
      storageDir: join(root, 'bob-node'),
      bootstrap
    });
    carolNode = new CommonwealthRuntime({
      nodeId: 'carol-node',
      storageDir: join(root, 'carol-node'),
      bootstrap
    });

    await Promise.all([
      founderA.start(),
      operatorB.start(),
      aliceNode.start(),
      bobNode.start(),
      carolNode.start()
    ]);

    const alice = createMemberIdentity({ label: 'Alice' });
    const bob = createMemberIdentity({ label: 'Bob' });
    const carol = createMemberIdentity({ label: 'Carol' });

    const { charterFeedKeyHex, totalOps } = await setupFoundingCharter(founderA, [alice, bob, carol]);
    await operatorB._meshNode.registerBlindMirror(charterFeedKeyHex);
    await operatorB._meshNode.waitForFeedLength(
      operatorB._meshNode.blindMirrorStore.mirrors.get(charterFeedKeyHex),
      totalOps
    );

    aliceNode.registerLocalMember(alice);
    bobNode.registerLocalMember(bob);
    carolNode.registerLocalMember(carol);

    await Promise.all([
      aliceNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps }),
      bobNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps }),
      carolNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps })
    ]);

    for (const [node, member] of [
      [aliceNode, alice],
      [bobNode, bob],
      [carolNode, carol]
    ]) {
      node.authorizeApp({
        memberId: member.id,
        appId: CHANNELS_APP_ID,
        scopes: [...REQUIRED_CHANNELS_SCOPES, 'event:subscribe'],
        approvedByUser: true
      });
    }

    const aliceChannels = new ChannelsService(aliceNode.getAppContext(alice.id, CHANNELS_APP_ID));
    const bobCtx = bobNode.getAppContext(bob.id, CHANNELS_APP_ID);
    const bobChannels = new ChannelsService(bobCtx);
    const carolChannels = new ChannelsService(carolNode.getAppContext(carol.id, CHANNELS_APP_ID));

    const aliceEvents = [];
    aliceNode
      .getAppContext(alice.id, CHANNELS_APP_ID)
      .event.subscribe('channel:roadmap', (ev) => aliceEvents.push(ev));

    // 1. Alice creates a default private E2EE channel and distributes epoch 1 key to Bob & Carol
    const created = await aliceChannels.createChannel({
      slug: 'roadmap',
      title: 'Founding Roadmap',
      memberIds: [bob.id, carol.id],
      operatorMirror: operatorB
    });
    assert.equal(created.visibility, 'private');
    assert.equal(created.nonIndexable, true);
    assert.equal(created.prohibitAiTraining, true);
    assert.equal(created.epoch, 1);

    await bobChannels.syncChannelKeys({ senderFeedKeys: [created.outboxFeedKeyHex], minBlocks: 2 });
    await carolChannels.syncChannelKeys({ senderFeedKeys: [created.outboxFeedKeyHex], minBlocks: 2 });

    // 2. Alice posts private message in epoch 1, mirrored on Operator B
    const secretEpoch1 = 'Private roadmap alpha 771';
    const post1 = await aliceChannels.postPrivateMessage({
      slug: 'roadmap',
      text: secretEpoch1,
      operatorMirror: operatorB
    });
    assert.equal(post1.epoch, 1);
    assert.equal(aliceEvents.length, 1);

    // Operator B's blind mirror disk contains zero plaintext of the private channel post
    const mirrorAudit = await operatorB._meshNode.inspectBlindMirrorDisk(post1.feedKeyHex, secretEpoch1);
    assert.equal(mirrorAudit.containsPlaintext, false);
    assert(mirrorAudit.totalBytes > 0);

    // Both Bob and Carol can read epoch 1
    const bobRead1 = await bobChannels.readPrivateChannel({
      slug: 'roadmap',
      writerFeedKeys: [post1.feedKeyHex]
    });
    assert.equal(bobRead1.length, 1);
    assert.equal(bobRead1[0].text, secretEpoch1);
    assert.equal(bobRead1[0].epoch, 1);

    const carolRead1 = await carolChannels.readPrivateChannel({
      slug: 'roadmap',
      writerFeedKeys: [post1.feedKeyHex]
    });
    assert.equal(carolRead1.length, 1);
    assert.equal(carolRead1[0].text, secretEpoch1);

    // Anti-repurposing guards forbid archive export/search/public posting on private channels
    await assert.rejects(
      aliceChannels.exportPublicKnowledgeArchive({ slug: 'roadmap' }),
      (err) => err instanceof ArchivePolicyError && err.code === 'PRIVATE_CHANNEL_ARCHIVE_FORBIDDEN'
    );
    await assert.rejects(
      bobChannels.exportPublicKnowledgeArchive({
        slug: 'roadmap',
        writerFeedKeys: [post1.feedKeyHex]
      }),
      (err) => err instanceof ArchivePolicyError && err.code === 'PRIVATE_CHANNEL_ARCHIVE_FORBIDDEN'
    );
    await assert.rejects(
      aliceChannels.searchPublicArchive({ slug: 'roadmap', query: 'alpha' }),
      (err) => err instanceof ArchivePolicyError && err.code === 'PRIVATE_CHANNEL_ARCHIVE_FORBIDDEN'
    );
    await assert.rejects(
      aliceChannels.postPublicArchiveMessage({
        slug: 'roadmap',
        text: 'leaked',
        acknowledgePublicArchive: true
      }),
      (err) => err instanceof ArchivePolicyError && err.code === 'PRIVATE_CHANNEL_CANNOT_POST_PUBLIC'
    );

    // 3. Rotate key to epoch 2, keeping ONLY Bob (removing Carol)
    const rotated = await aliceChannels.rotatePrivateChannelKey({
      slug: 'roadmap',
      remainingMemberIds: [bob.id],
      operatorMirror: operatorB
    });
    assert.equal(rotated.epoch, 2);
    assert.deepEqual(rotated.distributedTo, [bob.id]);

    const secretEpoch2 = 'Epoch 2 confidential steward transition 994';
    const post2 = await aliceChannels.postPrivateMessage({
      slug: 'roadmap',
      text: secretEpoch2,
      operatorMirror: operatorB
    });
    assert.equal(post2.epoch, 2);

    // Bob syncs epoch 2 key and decrypts both epoch 1 and epoch 2
    await bobChannels.syncChannelKeys({ senderFeedKeys: [rotated.outboxFeedKeyHex], minBlocks: 3 });
    const bobRead2 = await bobChannels.readPrivateChannel({
      slug: 'roadmap',
      writerFeedKeys: [post1.feedKeyHex]
    });
    assert.equal(bobRead2.length, 2);
    assert.equal(bobRead2[0].text, secretEpoch1);
    assert.equal(bobRead2[1].text, secretEpoch2);

    // Carol syncs outbox but receives no epoch 2 key -> can read epoch 1 ONLY, never epoch 2
    await carolChannels.syncChannelKeys({ senderFeedKeys: [rotated.outboxFeedKeyHex], minBlocks: 3 });
    const carolRead2 = await carolChannels.readPrivateChannel({
      slug: 'roadmap',
      writerFeedKeys: [post1.feedKeyHex]
    });
    assert.equal(carolRead2.length, 1);
    assert.equal(carolRead2[0].text, secretEpoch1);
    assert.equal(carolRead2.some((m) => m.text === secretEpoch2), false);

    await assert.rejects(
      carolChannels.readPrivateChannel({
        slug: 'roadmap',
        writerFeedKeys: [post1.feedKeyHex],
        strict: true
      }),
      (err) => err instanceof DecryptionError
    );

    // 4. Opt-in Public Knowledge Archive requires explicit consent and supports searchable export
    const pubChannel = await aliceChannels.createChannel({
      slug: 'civic-minutes',
      title: 'Civic Assembly Minutes',
      publicArchiveOptIn: true,
      urbitBridgeOptIn: true
    });
    assert.equal(pubChannel.visibility, 'public-archive');
    assert.equal(pubChannel.nonIndexable, false);
    assert.equal(pubChannel.prohibitAiTraining, true);
    assert.equal(pubChannel.urbitBridgeOptIn, true);
    assert.match(pubChannel.prePostNotice, /PUBLIC ARCHIVE/);

    await assert.rejects(
      aliceChannels.postPublicArchiveMessage({
        slug: 'civic-minutes',
        text: 'Unconsented post',
        acknowledgePublicArchive: false
      }),
      (err) => err instanceof ArchivePolicyError && err.code === 'PUBLIC_ARCHIVE_CONSENT_REQUIRED'
    );

    const archPost1 = await aliceChannels.postPublicArchiveMessage({
      slug: 'civic-minutes',
      text: 'Ratified governance quorum protocol v1',
      acknowledgePublicArchive: true,
      operatorMirror: operatorB
    });
    await aliceChannels.postPublicArchiveMessage({
      slug: 'civic-minutes',
      text: 'Infrastructure relay checklist for week 2',
      acknowledgePublicArchive: true,
      operatorMirror: operatorB
    });

    const exported = await bobChannels.exportPublicKnowledgeArchive({
      slug: 'civic-minutes',
      writerFeedKeys: [archPost1.feedKeyHex]
    });
    assert.equal(exported.visibility, 'public-archive');
    assert.equal(exported.prohibitAiTraining, true);
    assert.equal(exported.entries.length, 2);

    const searchHits = await bobChannels.searchPublicArchive({
      slug: 'civic-minutes',
      query: 'QUORUM',
      writerFeedKeys: [archPost1.feedKeyHex]
    });
    assert.equal(searchHits.length, 1);
    assert.equal(searchHits[0].text, 'Ratified governance quorum protocol v1');

    // Suppress unused variable warning for bobCtx
    assert.equal(bobCtx.appId, CHANNELS_APP_ID);
  } finally {
    if (carolNode) await carolNode.close();
    if (bobNode) await bobNode.close();
    if (aliceNode) await aliceNode.close();
    if (operatorB) await operatorB.close();
    if (founderA) await founderA.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Tier 1.2 Commonwealth Mail: offline blind-mirror E2EE delivery, silent-downgrade blocks and external gateway consent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-svc-mail-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });

  let founderA;
  let operatorB;
  let aliceNode;
  let bobNode;

  try {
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
    aliceNode = new CommonwealthRuntime({
      nodeId: 'alice-node',
      storageDir: join(root, 'alice-node'),
      bootstrap
    });

    await Promise.all([founderA.start(), operatorB.start(), aliceNode.start()]);

    const alice = createMemberIdentity({ label: 'Alice' });
    const bob = createMemberIdentity({ label: 'Bob' });

    const { charterFeedKeyHex, totalOps } = await setupFoundingCharter(founderA, [alice, bob]);
    await operatorB._meshNode.registerBlindMirror(charterFeedKeyHex);
    await operatorB._meshNode.waitForFeedLength(
      operatorB._meshNode.blindMirrorStore.mirrors.get(charterFeedKeyHex),
      totalOps
    );

    aliceNode.registerLocalMember(alice);
    await aliceNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });
    aliceNode.authorizeApp({
      memberId: alice.id,
      appId: MAIL_APP_ID,
      scopes: [...REQUIRED_MAIL_SCOPES],
      approvedByUser: true
    });

    const aliceMail = new MailService(aliceNode.getAppContext(alice.id, MAIL_APP_ID));

    // Silent-downgrade guards
    await assert.rejects(
      aliceMail.sendInternalMail({
        toMemberId: bob.id,
        subject: 'Forbidden fallback',
        body: 'Must fail',
        allowPlaintextFallback: true
      }),
      (err) => err instanceof SilentDowngradeError
    );
    await assert.rejects(
      aliceMail.sendInternalMail({
        toMemberId: 'bob@external.example',
        subject: 'Wrong path',
        body: 'Must fail'
      }),
      (err) => err instanceof SilentDowngradeError
    );

    // External gateway guards
    await assert.rejects(
      aliceMail.prepareExternalGatewayEnvelope({
        toExternalAddress: bob.id,
        subject: 'Internal member',
        body: 'Never external',
        acknowledgeUnencryptedGateway: true
      }),
      (err) => err instanceof SilentDowngradeError
    );
    await assert.rejects(
      aliceMail.prepareExternalGatewayEnvelope({
        toExternalAddress: 'press@example.org',
        subject: 'Notice',
        body: 'Public note',
        acknowledgeUnencryptedGateway: false
      }),
      (err) => err instanceof ExternalGatewayConsentError
    );
    await assert.rejects(
      aliceMail.prepareExternalGatewayEnvelope({
        toExternalAddress: 'press@example.org',
        subject: 'Notice',
        body: 'Public note',
        acknowledgeUnencryptedGateway: true
      }),
      (err) => err instanceof ExternalGatewayConsentError
    );

    aliceNode.authorizeApp({
      memberId: alice.id,
      appId: MAIL_APP_ID,
      scopes: [EXTERNAL_GATEWAY_SCOPE],
      approvedByUser: true
    });
    const externalEnvelope = await aliceMail.prepareExternalGatewayEnvelope({
      toExternalAddress: 'press@example.org',
      subject: 'External Inquiry',
      body: 'Plaintext gateway notice',
      acknowledgeUnencryptedGateway: true
    });
    assert.equal(externalEnvelope.confidentialityIndicator, EXTERNAL_INDICATOR);
    assert.equal(externalEnvelope.queuedForTier3Gateway, true);

    // Alice sends internal E2EE mail to Bob and mirrors her outbox onto Operator B
    const mailSubject = 'Quorum Meeting Agenda';
    const mailBody = 'Verify steward quorum signatures at 18:00 UTC secret-8821';
    const sent = await aliceMail.sendInternalMail({
      toMemberId: bob.id,
      subject: mailSubject,
      body: mailBody,
      operatorMirror: operatorB
    });
    assert.equal(sent.confidentialityIndicator, INTERNAL_INDICATOR);

    // Blind mirror stores zero plaintext of Alice's mail
    const mailMirrorAudit = await operatorB._meshNode.inspectBlindMirrorDisk(sent.feedKeyHex, mailBody);
    assert.equal(mailMirrorAudit.containsPlaintext, false);
    assert(mailMirrorAudit.totalBytes > 0);

    // Alice shuts down completely!
    await aliceNode.close();
    aliceNode = null;
    await founderA.close();
    founderA = null;

    // Bob comes online later, pointing at Bootstrap + Operator B
    bobNode = new CommonwealthRuntime({
      nodeId: 'bob-node',
      storageDir: join(root, 'bob-node'),
      bootstrap
    });
    await bobNode.start();
    bobNode.registerLocalMember(bob);
    await bobNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });

    bobNode.authorizeApp({
      memberId: bob.id,
      appId: MAIL_APP_ID,
      scopes: [...REQUIRED_MAIL_SCOPES, 'event:subscribe'],
      approvedByUser: true
    });

    const bobCtx = bobNode.getAppContext(bob.id, MAIL_APP_ID);
    const bobMail = new MailService(bobCtx);
    const mailEvents = [];
    bobCtx.event.subscribe('mail:received', (ev) => mailEvents.push(ev));

    const inbox = await bobMail.syncInbox({
      senderFeedKeys: [sent.feedKeyHex],
      minBlocks: 1
    });
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].senderId, alice.id);
    assert.equal(inbox[0].subject, mailSubject);
    assert.equal(inbox[0].body, mailBody);
    assert.equal(inbox[0].confidentialityIndicator, INTERNAL_INDICATOR);
    assert.equal(mailEvents.length, 1);
    assert.equal(mailEvents[0].data.messageId, sent.messageId);
  } finally {
    if (bobNode) await bobNode.close();
    if (aliceNode) await aliceNode.close();
    if (operatorB) await operatorB.close();
    if (founderA) await founderA.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Tier 1.3 Decentralized Git & Builder Package Exchange: bundle publish, offline clone, signed patch and pear:// install', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-svc-git-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });

  let founderA;
  let operatorB;
  let aliceNode;
  let bobNode;

  try {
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
    aliceNode = new CommonwealthRuntime({
      nodeId: 'alice-node',
      storageDir: join(root, 'alice-node'),
      bootstrap
    });

    await Promise.all([founderA.start(), operatorB.start(), aliceNode.start()]);

    const alice = createMemberIdentity({ label: 'Alice' });
    const bob = createMemberIdentity({ label: 'Bob' });

    const { charterFeedKeyHex, totalOps } = await setupFoundingCharter(founderA, [alice, bob]);
    await operatorB._meshNode.registerBlindMirror(charterFeedKeyHex);
    await operatorB._meshNode.waitForFeedLength(
      operatorB._meshNode.blindMirrorStore.mirrors.get(charterFeedKeyHex),
      totalOps
    );

    aliceNode.registerLocalMember(alice);
    await aliceNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });
    aliceNode.authorizeApp({
      memberId: alice.id,
      appId: GIT_APP_ID,
      scopes: [...REQUIRED_GIT_SCOPES],
      approvedByUser: true
    });

    const aliceGit = new GitExchangeService(aliceNode.getAppContext(alice.id, GIT_APP_ID));

    // Create a real temporary Git repository with hello.js
    const sourceRepoDir = join(root, 'source-repo');
    await mkdtemp(join(root, 'prep-')).then((p) => rm(p, { recursive: true, force: true }));
    execFileSync('git', ['init', sourceRepoDir], { stdio: 'pipe' });
    execFileSync('git', ['-C', sourceRepoDir, 'config', 'user.email', 'alice@commonwealth.local'], {
      stdio: 'pipe'
    });
    execFileSync('git', ['-C', sourceRepoDir, 'config', 'user.name', 'Alice'], { stdio: 'pipe' });
    const helloSource = "'use strict';\nmodule.exports = () => 'Hello Digital Commonwealth';\n";
    await writeFile(join(sourceRepoDir, 'hello.js'), helloSource, 'utf8');
    execFileSync('git', ['-C', sourceRepoDir, 'add', 'hello.js'], { stdio: 'pipe' });
    execFileSync('git', ['-C', sourceRepoDir, 'commit', '-m', 'Initial commit'], { stdio: 'pipe' });

    // Alice publishes git bundle, signed patch, and pear:// builder app mirrored on Operator B
    const bundlePub = await aliceGit.publishRepositoryBundle({
      repoDir: sourceRepoDir,
      repoSlug: 'civic-cli',
      description: 'Decentralized civic CLI',
      operatorMirror: operatorB
    });
    assert.match(bundlePub.headCommit, /^[0-9a-f]{40}$/);

    const patchPub = await aliceGit.publishIssueOrPatch({
      repoSlug: 'civic-cli',
      kind: 'patch',
      title: 'Add greet option',
      body: 'Supports custom greeting',
      diffText: '+console.log("greet");',
      operatorMirror: operatorB
    });

    const pkgPub = await aliceGit.publishBuilderPackage({
      targetAppId: 'civic-notes',
      version: '0.2.0',
      pearLink: 'pear://civic-notes-v020',
      files: {
        'index.js': 'exports.run = () => "civic-notes";\n',
        'README.txt': 'Civic Notes 0.2.0'
      },
      requestedScopes: ['storage:read:civic-notes', 'storage:write:civic-notes'],
      summary: 'Peer-to-peer civic notes',
      operatorMirror: operatorB
    });

    // Alice shuts down completely!
    await aliceNode.close();
    aliceNode = null;
    await founderA.close();
    founderA = null;

    // Bob comes online and clones repo, reads signed patch and installs pear:// app from Operator B
    bobNode = new CommonwealthRuntime({
      nodeId: 'bob-node',
      storageDir: join(root, 'bob-node'),
      bootstrap
    });
    await bobNode.start();
    bobNode.registerLocalMember(bob);
    await bobNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });
    bobNode.authorizeApp({
      memberId: bob.id,
      appId: GIT_APP_ID,
      scopes: [...REQUIRED_GIT_SCOPES],
      approvedByUser: true
    });

    const bobGit = new GitExchangeService(bobNode.getAppContext(bob.id, GIT_APP_ID));
    const clonedDir = join(root, 'cloned-repo');

    const cloned = await bobGit.cloneRepositoryFromFeed({
      feedKeyHex: bundlePub.feedKeyHex,
      targetDir: clonedDir,
      minBlocks: 1
    });
    assert.equal(cloned.repoSlug, 'civic-cli');
    assert.equal(cloned.headCommit, bundlePub.headCommit);

    const clonedHello = await readFile(join(clonedDir, 'hello.js'), 'utf8');
    assert.equal(clonedHello, helloSource);
    const clonedHead = execFileSync('git', ['-C', clonedDir, 'rev-parse', 'HEAD'], {
      encoding: 'utf8'
    }).trim();
    assert.equal(clonedHead, bundlePub.headCommit);

    const patches = await bobGit.listIssuesAndPatches({
      feedKeyHex: patchPub.feedKeyHex,
      minBlocks: 1
    });
    assert.equal(patches.length, 1);
    assert.equal(patches[0].kind, 'patch');
    assert.equal(patches[0].title, 'Add greet option');
    assert.equal(patches[0].authorId, alice.id);

    await assert.rejects(
      bobGit.installBuilderPackage({
        directoryFeedKeyHex: pkgPub.directoryFeedKeyHex,
        targetAppId: 'civic-notes',
        approvedByUser: false
      }),
      (err) => err instanceof UserConsentRequiredError
    );

    const installed = await bobGit.installBuilderPackage({
      directoryFeedKeyHex: pkgPub.directoryFeedKeyHex,
      targetAppId: 'civic-notes',
      approvedByUser: true
    });
    assert.equal(installed.installed, true);
    assert.equal(installed.appId, 'civic-notes');
    assert.equal(installed.pearLink, 'pear://civic-notes-v020');

    const notesCtx = bobNode.getAppContext(bob.id, 'civic-notes');
    assert.equal(notesCtx.authorization.hasScope('storage:write:civic-notes'), true);
    await notesCtx.storage.put('note-1', { title: 'Hello from Bob' });
    assert.deepEqual(await notesCtx.storage.get('note-1'), { title: 'Hello from Bob' });

    // Missing package check
    await assert.rejects(
      bobGit.installBuilderPackage({
        directoryFeedKeyHex: pkgPub.directoryFeedKeyHex,
        targetAppId: 'nonexistent-app',
        approvedByUser: true
      }),
      (err) => err instanceof GitExchangeError
    );

    // Corrupted bundle digest guard
    const tamperedGit = new GitExchangeService({
      appId: GIT_APP_ID,
      publishing: {
        async fetchFeed() {
          return [
            {
              authorId: alice.id,
              metadata: { kind: 'git-bundle', repoSlug: 'civic-cli' },
              content: {
                repoSlug: 'civic-cli',
                headCommit: bundlePub.headCommit,
                bundleSha256: '00'.repeat(32),
                bundleBase64: Buffer.from('corrupted-bytes').toString('base64')
              }
            }
          ];
        }
      },
      federation: {},
      applicationDiscovery: {}
    });
    await assert.rejects(
      tamperedGit.cloneRepositoryFromFeed({
        feedKeyHex: bundlePub.feedKeyHex,
        targetDir: join(root, 'tampered-clone')
      }),
      (err) => err instanceof GitExchangeError && err.code === 'BUNDLE_DIGEST_MISMATCH'
    );
  } finally {
    if (bobNode) await bobNode.close();
    if (aliceNode) await aliceNode.close();
    if (operatorB) await operatorB.close();
    if (founderA) await founderA.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('GitExchangeService: multi-chunk git bundle publish, clone, mid-upload refetch and missing/corrupted chunk guards', async () => {
  assert.equal(DEFAULT_MAX_INLINE_BUNDLE_BYTES, 2 * 1024 * 1024);

  const root = await mkdtemp(join(tmpdir(), 'cw-svc-git-chunked-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });

  let founderA;
  let operatorB;
  let aliceNode;
  let bobNode;

  try {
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
    aliceNode = new CommonwealthRuntime({
      nodeId: 'alice-node',
      storageDir: join(root, 'alice-node'),
      bootstrap
    });

    await Promise.all([founderA.start(), operatorB.start(), aliceNode.start()]);

    const alice = createMemberIdentity({ label: 'Alice' });
    const bob = createMemberIdentity({ label: 'Bob' });

    const { charterFeedKeyHex, totalOps } = await setupFoundingCharter(founderA, [alice, bob]);
    await operatorB._meshNode.registerBlindMirror(charterFeedKeyHex);
    await operatorB._meshNode.waitForFeedLength(
      operatorB._meshNode.blindMirrorStore.mirrors.get(charterFeedKeyHex),
      totalOps
    );

    aliceNode.registerLocalMember(alice);
    await aliceNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });
    aliceNode.authorizeApp({
      memberId: alice.id,
      appId: GIT_APP_ID,
      scopes: [...REQUIRED_GIT_SCOPES],
      approvedByUser: true
    });

    const aliceGitCtx = aliceNode.getAppContext(alice.id, GIT_APP_ID);
    const aliceGit = new GitExchangeService(aliceGitCtx, { maxInlineBundleBytes: 256 });

    // Create a temporary Git repo whose bundle exceeds 256 bytes across multiple chunks
    const sourceRepoDir = join(root, 'chunked-source-repo');
    await mkdtemp(join(root, 'prep-')).then((p) => rm(p, { recursive: true, force: true }));
    execFileSync('git', ['init', sourceRepoDir], { stdio: 'pipe' });
    execFileSync('git', ['-C', sourceRepoDir, 'config', 'user.email', 'alice@commonwealth.local'], {
      stdio: 'pipe'
    });
    execFileSync('git', ['-C', sourceRepoDir, 'config', 'user.name', 'Alice'], { stdio: 'pipe' });

    // Incompressible-ish multi-line payload guarantees bundle > 1 KiB (4+ chunks at 256 B)
    const payloadLines = [];
    for (let i = 0; i < 64; i++) {
      payloadLines.push(`entry-${i}-${((i * 2654435761) >>> 0).toString(16)}-${(i * 1103515245).toString(36)}`);
    }
    const payloadContent = payloadLines.join('\n') + '\n';
    await writeFile(join(sourceRepoDir, 'data.txt'), payloadContent, 'utf8');
    execFileSync('git', ['-C', sourceRepoDir, 'add', 'data.txt'], { stdio: 'pipe' });
    execFileSync('git', ['-C', sourceRepoDir, 'commit', '-m', 'Initial multi-chunk commit'], {
      stdio: 'pipe'
    });

    const bundlePub = await aliceGit.publishRepositoryBundle({
      repoDir: sourceRepoDir,
      repoSlug: 'large-repo',
      description: 'Multi-chunk repository test',
      operatorMirror: operatorB
    });
    assert.ok(bundlePub.chunkCount >= 3, `expected >= 3 chunks, got ${bundlePub.chunkCount}`);
    assert.equal(bundlePub.seq, bundlePub.chunkCount);
    assert.match(bundlePub.headCommit, /^[0-9a-f]{40}$/);

    // Shut down Alice and Founder so Bob clones solely via Operator B mirror
    await aliceNode.close();
    aliceNode = null;
    await founderA.close();
    founderA = null;

    bobNode = new CommonwealthRuntime({
      nodeId: 'bob-node',
      storageDir: join(root, 'bob-node'),
      bootstrap
    });
    await bobNode.start();
    bobNode.registerLocalMember(bob);
    await bobNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });
    bobNode.authorizeApp({
      memberId: bob.id,
      appId: GIT_APP_ID,
      scopes: [...REQUIRED_GIT_SCOPES],
      approvedByUser: true
    });

    const bobGitCtx = bobNode.getAppContext(bob.id, GIT_APP_ID);
    const bobGit = new GitExchangeService(bobGitCtx);
    const clonedDir = join(root, 'chunked-cloned-repo');

    const prevCwd = process.cwd();
    let cloned;
    try {
      process.chdir(root);
      cloned = await bobGit.cloneRepositoryFromFeed({
        feedKeyHex: bundlePub.feedKeyHex,
        targetDir: clonedDir,
        minBlocks: bundlePub.seq + 1
      });
    } finally {
      process.chdir(prevCwd);
    }
    assert.equal(cloned.repoSlug, 'large-repo');
    assert.equal(cloned.headCommit, bundlePub.headCommit);
    assert.equal(cloned.bundleSha256, bundlePub.bundleSha256);

    const clonedData = await readFile(join(clonedDir, 'data.txt'), 'utf8');
    assert.equal(clonedData, payloadContent);
    const clonedHead = execFileSync('git', ['-C', clonedDir, 'rev-parse', 'HEAD'], {
      encoding: 'utf8'
    }).trim();
    assert.equal(clonedHead, bundlePub.headCommit);

    // Fetch raw feed entries to verify chunk layout and guard failures
    const feedEntries = await bobGitCtx.publishing.fetchFeed({
      feedKeyHex: bundlePub.feedKeyHex,
      minBlocks: bundlePub.seq + 1
    });
    const chunkEntries = feedEntries.filter((e) => e.metadata?.kind === 'git-bundle-chunk');
    assert.equal(chunkEntries.length, bundlePub.chunkCount);

    // Mid-upload refetch: first call sees only chunk 0, second call fetches full feed up to expectedMin
    let fetchCalls = 0;
    const refetchGit = new GitExchangeService({
      appId: GIT_APP_ID,
      publishing: {
        async fetchFeed({ minBlocks }) {
          fetchCalls += 1;
          if (fetchCalls === 1) {
            return [feedEntries[0]];
          }
          assert.equal(minBlocks, 1 + bundlePub.chunkCount);
          return feedEntries;
        }
      },
      federation: {},
      applicationDiscovery: {}
    });
    const refetchedCloneDir = join(root, 'chunked-refetch-clone');
    const refetched = await refetchGit.cloneRepositoryFromFeed({
      feedKeyHex: bundlePub.feedKeyHex,
      targetDir: refetchedCloneDir,
      minBlocks: 1
    });
    assert.equal(fetchCalls, 2);
    assert.equal(refetched.headCommit, bundlePub.headCommit);

    // Missing chunk guard
    const missingChunkEntries = feedEntries.filter(
      (e) => !(e.metadata?.kind === 'git-bundle-chunk' && e.content.chunkIndex === 1)
    );
    const missingChunkGit = new GitExchangeService({
      appId: GIT_APP_ID,
      publishing: {
        async fetchFeed() {
          return missingChunkEntries;
        }
      },
      federation: {},
      applicationDiscovery: {}
    });
    await assert.rejects(
      missingChunkGit.cloneRepositoryFromFeed({
        feedKeyHex: bundlePub.feedKeyHex,
        targetDir: join(root, 'missing-chunk-clone')
      }),
      (err) => err instanceof GitExchangeError && err.code === 'MISSING_GIT_BUNDLE_CHUNK_1'
    );

    // Corrupted chunk digest guard
    const corruptedChunkEntries = feedEntries.map((e) => {
      if (e.metadata?.kind === 'git-bundle-chunk' && e.content.chunkIndex === 0) {
        return {
          ...e,
          content: {
            ...e.content,
            chunkBase64: Buffer.from('corrupted-chunk-bytes').toString('base64')
          }
        };
      }
      return e;
    });
    const corruptedChunkGit = new GitExchangeService({
      appId: GIT_APP_ID,
      publishing: {
        async fetchFeed() {
          return corruptedChunkEntries;
        }
      },
      federation: {},
      applicationDiscovery: {}
    });
    await assert.rejects(
      corruptedChunkGit.cloneRepositoryFromFeed({
        feedKeyHex: bundlePub.feedKeyHex,
        targetDir: join(root, 'corrupted-chunk-clone')
      }),
      (err) => err instanceof GitExchangeError && err.code === 'BUNDLE_CHUNK_DIGEST_MISMATCH'
    );
  } finally {
    if (bobNode) await bobNode.close();
    if (aliceNode) await aliceNode.close();
    if (operatorB) await operatorB.close();
    if (founderA) await founderA.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('GitExchangeService: tail-first clone skips superseded multi-chunk repository pushes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-svc-git-tail-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });

  let founderA;
  let operatorB;
  let aliceNode;
  let charlieNode;

  try {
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
    aliceNode = new CommonwealthRuntime({
      nodeId: 'alice-node',
      storageDir: join(root, 'alice-node'),
      bootstrap
    });

    await Promise.all([founderA.start(), operatorB.start(), aliceNode.start()]);

    const alice = createMemberIdentity({ label: 'Alice' });
    const charlie = createMemberIdentity({ label: 'Charlie' });

    const { charterFeedKeyHex, totalOps } = await setupFoundingCharter(founderA, [alice, charlie]);
    await operatorB._meshNode.registerBlindMirror(charterFeedKeyHex);
    await operatorB._meshNode.waitForFeedLength(
      operatorB._meshNode.blindMirrorStore.mirrors.get(charterFeedKeyHex),
      totalOps
    );

    aliceNode.registerLocalMember(alice);
    await aliceNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });
    aliceNode.authorizeApp({
      memberId: alice.id,
      appId: GIT_APP_ID,
      scopes: [...REQUIRED_GIT_SCOPES],
      approvedByUser: true
    });

    const aliceGitCtx = aliceNode.getAppContext(alice.id, GIT_APP_ID);
    const aliceGit = new GitExchangeService(aliceGitCtx, { maxInlineBundleBytes: 256 });

    const sourceRepoDir = join(root, 'tail-source-repo');
    execFileSync('git', ['init', sourceRepoDir], { stdio: 'pipe' });
    execFileSync('git', ['-C', sourceRepoDir, 'config', 'user.email', 'alice@commonwealth.local'], {
      stdio: 'pipe'
    });
    execFileSync('git', ['-C', sourceRepoDir, 'config', 'user.name', 'Alice'], { stdio: 'pipe' });

    const makePayload = (tag) => {
      const lines = [];
      for (let i = 0; i < 64; i++) {
        lines.push(`${tag}-${i}-${((i * 2654435761) >>> 0).toString(16)}-${(i * 1103515245).toString(36)}`);
      }
      return lines.join('\n') + '\n';
    };

    const v1Content = makePayload('v1');
    await writeFile(join(sourceRepoDir, 'data.txt'), v1Content, 'utf8');
    execFileSync('git', ['-C', sourceRepoDir, 'add', 'data.txt'], { stdio: 'pipe' });
    execFileSync('git', ['-C', sourceRepoDir, 'commit', '-m', 'v1 multi-chunk commit'], {
      stdio: 'pipe'
    });

    const v1Pub = await aliceGit.publishRepositoryBundle({
      repoDir: sourceRepoDir,
      repoSlug: 'large-repo',
      description: 'v1 push',
      operatorMirror: operatorB
    });
    assert.ok(v1Pub.chunkCount >= 3, `expected >= 3 chunks for v1, got ${v1Pub.chunkCount}`);

    const v2Content = makePayload('v2');
    await writeFile(join(sourceRepoDir, 'data.txt'), v2Content, 'utf8');
    await writeFile(join(sourceRepoDir, 'release.txt'), 'release-v2\n', 'utf8');
    execFileSync('git', ['-C', sourceRepoDir, 'add', 'data.txt', 'release.txt'], { stdio: 'pipe' });
    execFileSync('git', ['-C', sourceRepoDir, 'commit', '-m', 'v2 multi-chunk commit'], {
      stdio: 'pipe'
    });

    const v2Pub = await aliceGit.publishRepositoryBundle({
      repoDir: sourceRepoDir,
      repoSlug: 'large-repo',
      description: 'v2 push',
      operatorMirror: operatorB
    });
    assert.equal(v2Pub.feedKeyHex, v1Pub.feedKeyHex);
    assert.ok(v2Pub.chunkCount >= 3, `expected >= 3 chunks for v2, got ${v2Pub.chunkCount}`);
    assert.ok(v2Pub.seq > v1Pub.seq + v2Pub.chunkCount);

    // Shut down Alice and Founder so Charlie clones solely via Operator B mirror
    await aliceNode.close();
    aliceNode = null;
    await founderA.close();
    founderA = null;

    charlieNode = new CommonwealthRuntime({
      nodeId: 'charlie-node',
      storageDir: join(root, 'charlie-node'),
      bootstrap
    });
    await charlieNode.start();
    charlieNode.registerLocalMember(charlie);
    await charlieNode.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: totalOps });
    charlieNode.authorizeApp({
      memberId: charlie.id,
      appId: GIT_APP_ID,
      scopes: [...REQUIRED_GIT_SCOPES],
      approvedByUser: true
    });

    const charlieGit = new GitExchangeService(charlieNode.getAppContext(charlie.id, GIT_APP_ID));
    const clonedDir = join(root, 'charlie-tail-cloned-repo');
    const cloned = await charlieGit.cloneRepositoryFromFeed({
      feedKeyHex: v2Pub.feedKeyHex,
      targetDir: clonedDir,
      minBlocks: 1
    });

    assert.equal(cloned.repoSlug, 'large-repo');
    assert.equal(cloned.headCommit, v2Pub.headCommit);
    assert.equal(cloned.bundleSha256, v2Pub.bundleSha256);

    const clonedData = await readFile(join(clonedDir, 'data.txt'), 'utf8');
    assert.equal(clonedData, v2Content);
    const clonedRelease = await readFile(join(clonedDir, 'release.txt'), 'utf8');
    assert.equal(clonedRelease, 'release-v2\n');
    const clonedHead = execFileSync('git', ['-C', clonedDir, 'rev-parse', 'HEAD'], {
      encoding: 'utf8'
    }).trim();
    assert.equal(clonedHead, v2Pub.headCommit);

    // Verify v1's superseded chunk 0 at block index 0 was never downloaded
    const replicaAlias = `pub-remote-${v2Pub.feedKeyHex.slice(0, 12)}`;
    const replica = charlieNode._meshNode.remoteReplicas.get(replicaAlias);
    assert.ok(replica, 'expected remote replica to be opened on Charlie');
    assert.equal(await replica.has(0), false, 'superseded v1 chunk 0 must not be downloaded');
  } finally {
    if (charlieNode) await charlieNode.close();
    if (aliceNode) await aliceNode.close();
    if (operatorB) await operatorB.close();
    if (founderA) await founderA.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});
