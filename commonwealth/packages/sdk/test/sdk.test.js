'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readdir, readFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const {
  createMemberIdentity,
  generateEd25519Keypair,
  createSignedCharterOp,
  verifyPersonaSignature,
  importPortableIdentityBundle
} = require('../../charter');
const { BootstrapNode, OperatorMeshNode } = require('../../mesh');
const {
  FOUNDATION_SELECTED,
  FOUNDATION_STATUS,
  COMPANION_BRIDGES,
  EXPECTED_CAPABILITY_IDS,
  CommonwealthSDKError,
  PermissionDeniedError,
  UserConsentRequiredError,
  NamespaceViolationError,
  SignatureVerificationError,
  IdentityNotFoundError,
  CommonwealthRuntime
} = require('..');

async function dirContainsSubstring(dir, needleStr) {
  const needle = Buffer.from(needleStr, 'utf8');
  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        if (await walk(fullPath)) return true;
      } else if (entry.isFile()) {
        const buf = await readFile(fullPath);
        if (buf.includes(needle)) return true;
      }
    }
    return false;
  }
  return walk(dir);
}

test('AppContext exposes all 8 sandboxed capabilities with zero raw meshNode or Hypercore leaks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-sdk-sandbox-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  let runtime;

  try {
    await bs.start();
    runtime = new CommonwealthRuntime({
      nodeId: 'sandbox-node',
      storageDir: join(root, 'node'),
      bootstrap: [bs.bootstrapEntry]
    });
    await runtime.start();

    const alice = createMemberIdentity({ label: 'Alice' });
    const pubView = runtime.registerLocalMember(alice);
    assert.equal(pubView.masterSeedHex, undefined);
    assert.equal(pubView.ed25519SeedHex, undefined);
    assert.equal(pubView.x25519Priv, undefined);

    runtime.authorizeApp({
      memberId: alice.id,
      appId: 'notes-app',
      scopes: [
        'identity:read',
        'identity:verify',
        'identity:persona',
        'identity:export',
        'federation:read'
      ],
      approvedByUser: true
    });

    const ctx = runtime.getAppContext(alice.id, 'notes-app');
    assert.equal(Object.isFrozen(ctx), true);
    assert.deepEqual(Object.keys(ctx), [
      'memberId',
      'appId',
      'identity',
      'authorization',
      'storage',
      'communications',
      'publishing',
      'federation',
      'event',
      'applicationDiscovery'
    ]);
    assert.equal(ctx.meshNode, undefined);
    assert.equal(ctx._meshNode, undefined);
    assert.equal(ctx.backend, undefined);
    assert.equal(ctx.hypercore, undefined);
    assert.equal(ctx.charterLedger, undefined);

    assert.deepEqual(EXPECTED_CAPABILITY_IDS, [
      'identity',
      'authorization',
      'storage',
      'communications',
      'publishing',
      'federation',
      'event',
      'application_discovery'
    ]);

    const meta = ctx.federation.getMetadata();
    assert.equal(meta.foundationSelected, FOUNDATION_SELECTED);
    assert.equal(meta.foundationStatus, FOUNDATION_STATUS);
    assert.deepEqual(meta.companionBridges, COMPANION_BRIDGES);
    assert.equal(meta.nodeId, 'sandbox-node');

    const profile = ctx.identity.getProfile();
    assert.equal(profile.id, alice.id);
    assert.equal(profile.masterSeedHex, undefined);
    assert.equal(profile.ed25519SeedHex, undefined);
    assert.equal(profile.x25519Priv, undefined);

    assert.throws(
      () => ctx.identity.resolveMember('nonexistent-member'),
      (err) => err instanceof IdentityNotFoundError
    );

    const challenge = { nonce: 'abc123', action: 'login' };
    const sig = ctx.identity.signChallenge('auth', challenge);
    assert.equal(ctx.identity.verifySignature(alice.id, 'auth', challenge, sig), true);
    assert.equal(ctx.identity.verifySignature(alice.id, 'other-domain', challenge, sig), false);

    // Cross-app challenge signature cannot verify in another app context
    runtime.authorizeApp({
      memberId: alice.id,
      appId: 'other-app',
      scopes: ['identity:verify'],
      approvedByUser: true
    });
    const otherCtx = runtime.getAppContext(alice.id, 'other-app');
    assert.equal(otherCtx.identity.verifySignature(alice.id, 'auth', challenge, sig), false);

    // Persona derivation hides seed and signs deterministically
    const persona = ctx.identity.derivePersona('forum-pseudonym', 0);
    assert.equal(persona.ed25519SeedHex, undefined);
    assert.equal(persona.domain, 'forum-pseudonym');
    const personaSig = persona.sign({ post: 'hello' });
    assert.equal(
      verifyPersonaSignature(persona.ed25519Pub, 'forum-pseudonym', { post: 'hello' }, personaSig),
      true
    );

    // Portable identity export requires explicit approvedByUser: true
    assert.throws(
      () => ctx.identity.exportPortableIdentity('strong-passphrase'),
      (err) => err instanceof UserConsentRequiredError
    );
    const exportedBundle = ctx.identity.exportPortableIdentity('strong-passphrase', {
      approvedByUser: true
    });
    const restored = importPortableIdentityBundle(exportedBundle, 'strong-passphrase');
    assert.equal(restored.id, alice.id);
    assert.equal(restored.masterSeedHex, alice.masterSeedHex);
  } finally {
    if (runtime) await runtime.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('User consent, scope isolation, NamespaceViolationError and encrypted StorageAPI at rest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-sdk-storage-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  let meshNode;
  let runtime;

  try {
    await bs.start();
    meshNode = new OperatorMeshNode({
      nodeId: 'storage-node',
      storageDir: join(root, 'node'),
      bootstrap: [bs.bootstrapEntry]
    });
    await meshNode.start();

    runtime = new CommonwealthRuntime({ meshNode });
    await runtime.start();

    const alice = createMemberIdentity({ label: 'Alice' });
    runtime.registerLocalMember(alice);

    // Unapproved request throws UserConsentRequiredError
    assert.throws(
      () =>
        runtime.authorizeApp({
          memberId: alice.id,
          appId: 'app-a',
          scopes: ['storage:write:app-a'],
          approvedByUser: false
        }),
      (err) => err instanceof UserConsentRequiredError
    );

    const appA = runtime.getAppContext(alice.id, 'app-a');
    const appB = runtime.getAppContext(alice.id, 'app-b');

    assert.throws(
      () => appA.authorization.requestPermissions(['storage:write'], { approvedByUser: false }),
      (err) => err instanceof UserConsentRequiredError
    );

    // Cross-app scope mismatch throws NamespaceViolationError
    assert.throws(
      () =>
        appA.authorization.requestPermissions(['storage:write:app-b'], { approvedByUser: true }),
      (err) => err instanceof NamespaceViolationError
    );

    // Grant narrow scope to app-a and generic storage scopes to app-b
    appA.authorization.requestPermissions(['storage:write:app-a', 'storage:read:app-a'], {
      approvedByUser: true
    });
    assert.equal(appA.authorization.hasScope('storage:write:app-a'), true);
    assert.equal(appA.authorization.hasScope('storage:write'), true);
    assert.equal(appA.authorization.hasScope('storage:write:app-b'), false);

    appB.authorization.requestPermissions(['storage:write', 'storage:read'], {
      approvedByUser: true
    });
    assert.equal(appB.authorization.hasScope('storage:write'), true);
    assert.equal(appB.authorization.hasScope('storage:write:app-b'), true);
    assert.equal(appB.authorization.hasScope('storage:write:app-a'), false);

    // Invalid storage keys throw NamespaceViolationError
    for (const badKey of ['../secret', '/abs/path', 'cw:charter', 'app:app-b:secret', 'bad key']) {
      await assert.rejects(
        appA.storage.put(badKey, { leak: true }),
        (err) => err instanceof NamespaceViolationError
      );
    }

    const secretText = 'ultra-confidential-notebook-secret-9988';
    await appA.storage.put('diary/entry-1', { text: secretText });
    await appB.storage.put('diary/entry-1', { text: 'app-b-separate-value' });

    assert.deepEqual(await appA.storage.get('diary/entry-1'), { text: secretText });
    assert.deepEqual(await appB.storage.get('diary/entry-1'), { text: 'app-b-separate-value' });
    assert.deepEqual(await appA.storage.listKeys(), ['diary/entry-1']);

    // Verify encrypted at rest on disk: neither key nor plaintext secret appears in node storage
    assert.equal(await dirContainsSubstring(join(root, 'node', 'feeds'), secretText), false);
    assert.equal(await dirContainsSubstring(join(root, 'node', 'feeds'), 'diary/entry-1'), false);

    const exported = await appA.storage.exportNamespace();
    assert.equal(exported.appId, 'app-a');
    assert.equal(exported.memberId, alice.id);
    assert.deepEqual(exported.entries, { 'diary/entry-1': { text: secretText } });
    assert.match(exported.digestSha256, /^[0-9a-f]{64}$/);

    await appA.storage.delete('diary/entry-1');
    assert.equal(await appA.storage.get('diary/entry-1'), null);
    assert.deepEqual(await appA.storage.listKeys(), []);
    // App B remains completely unaffected
    assert.deepEqual(await appB.storage.get('diary/entry-1'), { text: 'app-b-separate-value' });

    // Partial scope revocation & listGrantedScopes
    assert.deepEqual(appB.authorization.listGrantedScopes(), ['storage:read', 'storage:write']);
    appB.authorization.revokePermissions(['storage:write']);
    assert.deepEqual(appB.authorization.listGrantedScopes(), ['storage:read']);
    await assert.rejects(
      appB.storage.put('diary/entry-2', { nope: true }),
      (err) => err instanceof PermissionDeniedError
    );

    // Storage persists encrypted across runtime close & reopen on the same storageDir
    await runtime.close();
    runtime = new CommonwealthRuntime({
      nodeId: 'storage-node',
      storageDir: join(root, 'node'),
      bootstrap: [bs.bootstrapEntry]
    });
    await runtime.start();
    runtime.registerLocalMember(alice);
    runtime.authorizeApp({
      memberId: alice.id,
      appId: 'app-b',
      scopes: ['storage:read'],
      approvedByUser: true
    });
    const appBReopened = runtime.getAppContext(alice.id, 'app-b');
    assert.deepEqual(await appBReopened.storage.listKeys(), ['diary/entry-1']);
    assert.deepEqual(await appBReopened.storage.get('diary/entry-1'), {
      text: 'app-b-separate-value'
    });

    // Expired TTL revokes access automatically
    const nowSec = Math.floor(Date.now() / 1000);
    runtime.authorizeApp({
      memberId: alice.id,
      appId: 'short-lived',
      scopes: ['identity:read'],
      approvedByUser: true,
      ttlSeconds: 10,
      now: nowSec - 20
    });
    const expiredCtx = runtime.getAppContext(alice.id, 'short-lived');
    assert.equal(expiredCtx.authorization.hasScope('identity:read'), false);
    assert.throws(() => expiredCtx.identity.getProfile(), (err) => err instanceof PermissionDeniedError);
  } finally {
    if (runtime) await runtime.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Immediate capability revocation and charter membership revocation invariants', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-sdk-revoke-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  let runtime;

  try {
    await bs.start();
    runtime = new CommonwealthRuntime({
      nodeId: 'charter-node',
      storageDir: join(root, 'node'),
      bootstrap: [bs.bootstrapEntry]
    });
    await runtime.start();

    const s1 = generateEd25519Keypair();
    const s2 = generateEd25519Keypair();
    const s3 = generateEd25519Keypair();
    const alice = createMemberIdentity({ label: 'Alice' });
    const bob = createMemberIdentity({ label: 'Bob' });
    runtime.registerLocalMember(alice);
    runtime.registerLocalMember(bob);

    await runtime.applyCharterOp(
      createSignedCharterOp({
        seq: 0,
        timestamp: 1000,
        type: 'GENESIS',
        payload: {
          commonwealthName: 'Digital Commonwealth',
          threshold: 2,
          stewards: { s1: s1.publicKeyHex, s2: s2.publicKeyHex, s3: s3.publicKeyHex }
        },
        signers: [
          { stewardId: 's1', seedHex: s1.seedHex },
          { stewardId: 's2', seedHex: s2.seedHex }
        ]
      })
    );

    await runtime.applyCharterOp(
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
        signers: [
          { stewardId: 's1', seedHex: s1.seedHex },
          { stewardId: 's3', seedHex: s3.seedHex }
        ]
      })
    );

    await runtime.applyCharterOp(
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
        signers: [
          { stewardId: 's1', seedHex: s1.seedHex },
          { stewardId: 's2', seedHex: s2.seedHex }
        ]
      })
    );

    runtime.authorizeApp({
      memberId: alice.id,
      appId: 'town-square',
      scopes: [
        'identity:read',
        'identity:verify',
        'publishing:write',
        'publishing:read',
        'communications:send',
        'event:subscribe',
        'event:emit'
      ],
      approvedByUser: true
    });
    runtime.authorizeApp({
      memberId: bob.id,
      appId: 'town-square',
      scopes: ['event:emit', 'identity:verify'],
      approvedByUser: true
    });

    const aliceCtx = runtime.getAppContext(alice.id, 'town-square');
    const bobCtx = runtime.getAppContext(bob.id, 'town-square');

    // Event subscription delivers while authorized, then stops immediately upon revokeAppScopes
    const receivedEvents = [];
    aliceCtx.event.subscribe('announcements', (ev) => receivedEvents.push(ev));
    assert.equal(bobCtx.event.emit('announcements', { text: 'first' }), 1);
    assert.equal(receivedEvents.length, 1);

    runtime.revokeAppScopes({
      memberId: alice.id,
      appId: 'town-square',
      scopes: ['event:subscribe']
    });
    assert.equal(bobCtx.event.emit('announcements', { text: 'second' }), 0);
    assert.equal(receivedEvents.length, 1);

    // Alice signs a personal challenge & publishes while active
    const challengeSig = aliceCtx.identity.signChallenge('login', { ts: 42 });
    const pub1 = await aliceCtx.publishing.publishEntry({
      feedName: 'notes',
      content: 'Before revocation'
    });
    assert.equal(pub1.seq, 0);

    // Revoke Alice's charter membership via 2-of-3 due process
    await runtime.applyCharterOp(
      createSignedCharterOp({
        seq: 3,
        timestamp: 1005,
        type: 'REVOKE_MEMBERSHIP',
        payload: {
          memberId: alice.id,
          ruleCitation: 'Charter-IV-2',
          evidenceDigest: 'ab'.repeat(32),
          appealWindowSeconds: 86400,
          reasonSummary: 'Confirmed spam flood after notice'
        },
        signers: [
          { stewardId: 's2', seedHex: s2.seedHex },
          { stewardId: 's3', seedHex: s3.seedHex }
        ]
      })
    );

    // Revoked charter member is blocked from publishing & sending encrypted messages
    await assert.rejects(
      aliceCtx.publishing.publishEntry({ feedName: 'notes', content: 'After revocation' }),
      (err) => err instanceof PermissionDeniedError && err.code === 'ERR_MEMBERSHIP_REVOKED'
    );
    await assert.rejects(
      aliceCtx.communications.sendEncrypted({
        recipientMemberId: bob.id,
        payload: { msg: 'blocked' }
      }),
      (err) => err instanceof PermissionDeniedError && err.code === 'ERR_MEMBERSHIP_REVOKED'
    );

    // Personal cryptographic identity verification remains valid post-revocation!
    assert.equal(bobCtx.identity.verifySignature(alice.id, 'login', { ts: 42 }, challengeSig), true);
    assert.equal(aliceCtx.identity.getProfile().id, alice.id);
  } finally {
    if (runtime) await runtime.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Live multi-node Hyperswarm replication: blind mirror offline delivery, signed feeds and non-gatekept app discovery', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-sdk-live-mesh-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });

  let founderA;
  let operatorB;
  let memberC;
  let memberD;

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
    memberC = new CommonwealthRuntime({
      nodeId: 'member-c',
      storageDir: join(root, 'member-c'),
      bootstrap
    });

    await Promise.all([founderA.start(), operatorB.start(), memberC.start()]);

    const s1 = generateEd25519Keypair();
    const s2 = generateEd25519Keypair();
    const s3 = generateEd25519Keypair();

    const alice = createMemberIdentity({ label: 'Alice' });
    const bob = createMemberIdentity({ label: 'Bob' });

    // Founder A creates 2-of-3 charter and admits Alice & Bob
    const gRes = await founderA.applyCharterOp(
      createSignedCharterOp({
        seq: 0,
        timestamp: 2000,
        type: 'GENESIS',
        payload: {
          commonwealthName: 'Commonwealth Live Mesh',
          threshold: 2,
          stewards: { s1: s1.publicKeyHex, s2: s2.publicKeyHex, s3: s3.publicKeyHex }
        },
        signers: [
          { stewardId: 's1', seedHex: s1.seedHex },
          { stewardId: 's2', seedHex: s2.seedHex }
        ]
      })
    );
    const charterFeedKeyHex = gRes.charterFeedKeyHex;

    await founderA.applyCharterOp(
      createSignedCharterOp({
        seq: 1,
        timestamp: 2001,
        type: 'ADMIT_MEMBER',
        payload: {
          memberId: alice.id,
          label: alice.label,
          ed25519Pub: alice.ed25519Pub,
          x25519Pub: alice.x25519Pub,
          scopes: ['publishing:write']
        },
        signers: [
          { stewardId: 's1', seedHex: s1.seedHex },
          { stewardId: 's3', seedHex: s3.seedHex }
        ]
      })
    );

    await founderA.applyCharterOp(
      createSignedCharterOp({
        seq: 2,
        timestamp: 2002,
        type: 'ADMIT_MEMBER',
        payload: {
          memberId: bob.id,
          label: bob.label,
          ed25519Pub: bob.ed25519Pub,
          x25519Pub: bob.x25519Pub,
          scopes: ['publishing:write']
        },
        signers: [
          { stewardId: 's2', seedHex: s2.seedHex },
          { stewardId: 's3', seedHex: s3.seedHex }
        ]
      })
    );

    // Operator B mirrors the charter feed blindly
    await operatorB._meshNode.registerBlindMirror(charterFeedKeyHex);
    await operatorB._meshNode.waitForFeedLength(
      operatorB._meshNode.blindMirrorStore.mirrors.get(charterFeedKeyHex),
      3
    );

    // Member Node C (Alice) syncs charter from Founder A / Operator B
    memberC.registerLocalMember(alice);
    const syncC = await memberC.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: 3 });
    assert.equal(syncC.appliedCount, 3);
    assert.equal(memberC.charterLedger.isActiveMember(alice.id), true);
    assert.equal(memberC.charterLedger.isActiveMember(bob.id), true);

    // Authorize Alice on 'gazette-chat' and 'launcher' and 'other-app'
    memberC.authorizeApp({
      memberId: alice.id,
      appId: 'gazette-chat',
      scopes: [
        'publishing:write',
        'communications:send',
        'federation:read',
        'federation:sync'
      ],
      approvedByUser: true
    });
    memberC.authorizeApp({
      memberId: alice.id,
      appId: 'other-app',
      scopes: ['communications:send'],
      approvedByUser: true
    });
    memberC.authorizeApp({
      memberId: alice.id,
      appId: 'launcher',
      scopes: ['application_discovery:publish', 'federation:sync'],
      approvedByUser: true
    });

    const aliceChat = memberC.getAppContext(alice.id, 'gazette-chat');
    const aliceOther = memberC.getAppContext(alice.id, 'other-app');
    const aliceLauncher = memberC.getAppContext(alice.id, 'launcher');

    // Alice publishes a signed feed entry
    const pubRes = await aliceChat.publishing.publishEntry({
      feedName: 'gazette',
      content: 'Signed bulletin from Alice over Hypercore',
      metadata: { category: 'civic' }
    });

    // Alice sends E2EE messages to Bob (one for gazette-chat, one for other-app)
    const secretMsg = 'Meet at 14:00 UTC on relay 2 - private secret 7711';
    const commRes = await aliceChat.communications.sendEncrypted({
      recipientMemberId: bob.id,
      topic: 'direct',
      payload: { text: secretMsg }
    });
    await aliceOther.communications.sendEncrypted({
      recipientMemberId: bob.id,
      topic: 'direct',
      payload: { text: 'Wrong app message that gazette-chat must ignore' }
    });

    // Alice publishes a non-gatekept app bundle (charter publishing:write suffices, no steward gatekeeping!)
    const bundleRes = await aliceLauncher.applicationDiscovery.publishAppBundle({
      targetAppId: 'civic-poll',
      version: '1.0.0',
      pearLink: 'pear://civic-poll-v1',
      files: {
        'index.js': 'exports.run = () => "civic-poll";\n',
        'manifest.txt': 'Civic Poll 1.0.0'
      },
      requestedScopes: ['storage:read:civic-poll', 'storage:write:civic-poll'],
      summary: 'Simple community poll app'
    });

    // Operator B mirrors Alice's published feed, E2EE outbox, and app directory feed
    await aliceChat.federation.mirrorFeedOnOperator(operatorB, pubRes.feedKeyHex, { minBlocks: 1 });
    await aliceChat.federation.mirrorFeedOnOperator(operatorB, commRes.feedKeyHex, { minBlocks: 2 });
    await aliceLauncher.federation.mirrorFeedOnOperator(operatorB, bundleRes.directoryFeedKeyHex, {
      minBlocks: 1
    });

    // Verify Operator B's blind mirror disk contains NO plaintext of Alice's E2EE message
    const mirrorAudit = await operatorB._meshNode.inspectBlindMirrorDisk(commRes.feedKeyHex, secretMsg);
    assert.equal(mirrorAudit.containsPlaintext, false);
    assert(mirrorAudit.totalBytes > 0);

    // Test ContactBundle creation & verification (DNS-free numeric endpoints)
    const contactBundle = aliceChat.federation.createContactBundle({
      bootstrapEndpoints: [bs.endpoint],
      blindRelayEndpoints: ['127.0.0.1:49888'],
      appDirectoryFeedKey: bundleRes.directoryFeedKeyHex
    });
    const verifiedContact = aliceChat.federation.verifyContactBundle(contactBundle, alice.ed25519Pub);
    assert.equal(verifiedContact.valid, true);
    assert.deepEqual(verifiedContact.parsedBootstraps, [bs.bootstrapEntry]);

    // SHUT DOWN Founder A AND Member Node C (Alice) completely!
    await memberC.close();
    memberC = null;
    await founderA.close();
    founderA = null;

    // Now Bob comes online on Member Node D, pointing ONLY at Bootstrap + Operator B!
    memberD = new CommonwealthRuntime({
      nodeId: 'member-d',
      storageDir: join(root, 'member-d'),
      bootstrap
    });
    await memberD.start();
    memberD.registerLocalMember(bob);

    const syncD = await memberD.syncCharterFromFeed(charterFeedKeyHex, { minBlocks: 3 });
    assert.equal(syncD.appliedCount, 3);
    assert.equal(memberD.charterLedger.isActiveMember(alice.id), true);

    memberD.authorizeApp({
      memberId: bob.id,
      appId: 'gazette-chat',
      scopes: ['publishing:read', 'communications:receive', 'federation:read'],
      approvedByUser: true
    });
    memberD.authorizeApp({
      memberId: bob.id,
      appId: 'launcher',
      scopes: ['application_discovery:read', 'application_discovery:install'],
      approvedByUser: true
    });

    const bobChat = memberD.getAppContext(bob.id, 'gazette-chat');
    const bobLauncher = memberD.getAppContext(bob.id, 'launcher');

    // Bob replicates and verifies Alice's signed published feed from Operator B's blind mirror
    const fetchedPosts = await bobChat.publishing.fetchFeed({
      feedKeyHex: pubRes.feedKeyHex,
      minBlocks: 1
    });
    assert.equal(fetchedPosts.length, 1);
    assert.equal(fetchedPosts[0].content, 'Signed bulletin from Alice over Hypercore');
    assert.equal(fetchedPosts[0].authorId, alice.id);

    // Bob replicates and decrypts Alice's E2EE message from Operator B's blind mirror
    const syncedOutbox = await bobChat.communications.syncRemoteOutbox(commRes.feedKeyHex, {
      minBlocks: 2
    });
    assert.equal(syncedOutbox.count, 2);
    const received = await bobChat.communications.receiveEncrypted({
      topic: 'direct'
    });
    assert.equal(received.length, 1);
    assert.equal(received[0].senderId, alice.id);
    assert.equal(received[0].appId, 'gazette-chat');
    assert.deepEqual(received[0].payload, { text: secretMsg });

    // Bob replicates and verifies the non-gatekept app directory from Operator B
    const discovered = await bobLauncher.applicationDiscovery.listApps({
      directoryFeedKeyHex: bundleRes.directoryFeedKeyHex,
      minBlocks: 1
    });
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0].targetAppId, 'civic-poll');
    assert.equal(discovered[0].version, '1.0.0');

    // 1-byte mutation to bundle file is rejected with SignatureVerificationError BEFORE install!
    const pkg = structuredClone(discovered[0].bundlePackage);
    pkg.files['index.js'] = pkg.files['index.js'].replace('civic-poll', 'Civic-poll');
    assert.throws(
      () => bobLauncher.applicationDiscovery.verifyAppBundle(pkg),
      (err) => err instanceof SignatureVerificationError
    );
    await assert.rejects(
      bobLauncher.applicationDiscovery.installApp({ bundlePackage: pkg, approvedByUser: true }),
      (err) => err instanceof SignatureVerificationError
    );

    // Valid bundle requires user consent, then installs & grants requestedScopes
    await assert.rejects(
      bobLauncher.applicationDiscovery.installApp({
        bundlePackage: discovered[0].bundlePackage,
        approvedByUser: false
      }),
      (err) => err instanceof UserConsentRequiredError
    );
    const installResult = await bobLauncher.applicationDiscovery.installApp({
      bundlePackage: discovered[0].bundlePackage,
      approvedByUser: true
    });
    assert.equal(installResult.installed, true);
    assert.equal(installResult.appId, 'civic-poll');

    const bobPollCtx = memberD.getAppContext(bob.id, 'civic-poll');
    assert.equal(bobPollCtx.authorization.hasScope('storage:write:civic-poll'), true);
    await bobPollCtx.storage.put('vote-1', { choice: 'yes' });
    assert.deepEqual(await bobPollCtx.storage.get('vote-1'), { choice: 'yes' });
  } finally {
    if (memberD) await memberD.close();
    if (memberC) await memberC.close();
    if (operatorB) await operatorB.close();
    if (founderA) await founderA.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Tampered published feed entry is rejected with SignatureVerificationError', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cw-sdk-tamper-'));
  const bs = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  let runtime;

  try {
    await bs.start();
    runtime = new CommonwealthRuntime({
      nodeId: 'tamper-node',
      storageDir: join(root, 'node'),
      bootstrap: [bs.bootstrapEntry]
    });
    await runtime.start();

    const alice = createMemberIdentity({ label: 'Alice' });
    runtime.registerLocalMember(alice);
    runtime.authorizeApp({
      memberId: alice.id,
      appId: 'news',
      scopes: ['publishing:write', 'publishing:read'],
      approvedByUser: true
    });
    const ctx = runtime.getAppContext(alice.id, 'news');

    const { entry } = await ctx.publishing.publishEntry({
      feedName: 'wire',
      content: 'Authentic news'
    });
    const localFeed = runtime._meshNode.localFeeds.get(`pub-${alice.id}-news-wire`);
    await localFeed.append({ ...entry, content: 'Tampered news' });

    await assert.rejects(
      ctx.publishing.fetchFeed({ feedName: 'wire' }),
      (err) => err instanceof SignatureVerificationError
    );

    assert.ok(new CommonwealthSDKError('base', 'ERR_SDK') instanceof Error);
  } finally {
    if (runtime) await runtime.close();
    await bs.close();
    await rm(root, { recursive: true, force: true });
  }
});
