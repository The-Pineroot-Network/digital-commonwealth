'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  createMemberIdentity,
  generateEd25519Keypair,
  CharterLedger,
  createSignedCharterOp,
  sha256Hex,
  signDomain
} = require('../../packages/charter');
const { SDK_PUBLISH_DOMAIN } = require('../../packages/sdk');
const {
  BridgePolicyError,
  BridgeVerificationError,
  URBIT_PREFIXES,
  URBIT_SUFFIXES,
  schnorrGetPublicKey,
  schnorrSign,
  schnorrVerify,
  isValidPatp,
  createShipLinkAttestation,
  verifyShipLinkAttestation,
  exportEntryToUrbitFact,
  verifyUrbitFactSignature,
  createUrbitInboundPost,
  verifyAndIngestUrbitPost,
  deriveNostrKeypairFromMasterSeed,
  exportPublicEntryToNostrEvent,
  verifyNostrBridgedEvent
} = require('..');

function makePublishedEntry(member, {
  appId = 'cw_archive',
  feedName = 'public-announcements',
  content = { text: 'Digital Commonwealth Charter ratified.' },
  metadata = { visibility: 'public', urbitBridgeOptIn: true },
  publishedAt = 1765160000
} = {}) {
  const signable = {
    appId,
    authorId: member.id,
    authorPub: member.ed25519Pub,
    feedName,
    content,
    contentSha256: sha256Hex(content),
    metadata,
    publishedAt
  };
  const signature = signDomain(SDK_PUBLISH_DOMAIN, signable, member.ed25519SeedHex);
  return { ...signable, signature };
}

function makeInitializedLedgerWithMember(member) {
  const steward1 = createMemberIdentity({ label: 'Steward One' });
  const steward2 = createMemberIdentity({ label: 'Steward Two' });
  const steward3 = createMemberIdentity({ label: 'Steward Three' });
  const ledger = new CharterLedger();

  const genesis = createSignedCharterOp({
    seq: 0,
    timestamp: 1765150000,
    type: 'GENESIS',
    payload: {
      commonwealthName: 'Digital Commonwealth',
      charterPub: steward1.ed25519Pub,
      threshold: 2,
      stewards: {
        [steward1.id]: steward1.ed25519Pub,
        [steward2.id]: steward2.ed25519Pub,
        [steward3.id]: steward3.ed25519Pub
      }
    },
    signers: [steward1, steward2]
  });
  ledger.applyEntry(genesis);

  const admit = createSignedCharterOp({
    seq: 1,
    timestamp: 1765150100,
    type: 'ADMIT_MEMBER',
    payload: {
      memberId: member.id,
      label: member.label,
      ed25519Pub: member.ed25519Pub,
      x25519Pub: member.x25519Pub,
      scopes: ['publishing:write', 'publishing:read']
    },
    signers: [steward1, steward2]
  });
  ledger.applyEntry(admit);
  return ledger;
}

test('BIP-340 official test vectors 0 and 1 plus tamper rejection', () => {
  // BIP-340 Test Vector 0
  const sec0 = '0000000000000000000000000000000000000000000000000000000000000003';
  const aux0 = '0000000000000000000000000000000000000000000000000000000000000000';
  const msg0 = '0000000000000000000000000000000000000000000000000000000000000000';
  const expectedPub0 = 'f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9';
  const expectedSig0 =
    'e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca8215' +
    '25f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0';

  assert.equal(schnorrGetPublicKey(sec0), expectedPub0);
  assert.equal(schnorrSign(msg0, sec0, aux0), expectedSig0);
  assert.equal(schnorrVerify(msg0, expectedPub0, expectedSig0), true);

  // BIP-340 Test Vector 1
  const sec1 = 'b7e151628aed2a6abf7158809cf4f3c762e7160f38b4da56a784d9045190cfef';
  const aux1 = '0000000000000000000000000000000000000000000000000000000000000001';
  const msg1 = '243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89';
  const expectedPub1 = 'dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659';
  const expectedSig1 =
    '6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de3341' +
    '8906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a';

  assert.equal(schnorrGetPublicKey(sec1), expectedPub1);
  assert.equal(schnorrSign(msg1, sec1, aux1), expectedSig1);
  assert.equal(schnorrVerify(msg1, expectedPub1, expectedSig1), true);

  // Tamper checks
  const tamperedMsg = '0000000000000000000000000000000000000000000000000000000000000001';
  assert.equal(schnorrVerify(tamperedMsg, expectedPub0, expectedSig0), false);

  const flippedSig =
    (expectedSig0.startsWith('e') ? 'f' : 'e') + expectedSig0.slice(1);
  assert.equal(schnorrVerify(msg0, expectedPub0, flippedSig), false);
  assert.equal(schnorrVerify(msg0, expectedPub1, expectedSig0), false);
  assert.equal(schnorrVerify('bad-hex', expectedPub0, expectedSig0), false);
});

test('Urbit @p validator accepts valid galaxies/stars/planets/moons/comets and rejects invalid names', () => {
  assert.equal(URBIT_PREFIXES.length, 256);
  assert.equal(new Set(URBIT_PREFIXES).size, 256);
  assert.equal(URBIT_SUFFIXES.length, 256);
  assert.equal(new Set(URBIT_SUFFIXES).size, 256);

  assert.equal(isValidPatp('~zod'), true);
  assert.equal(isValidPatp('~marzod'), true);
  assert.equal(isValidPatp('~sampel-palnet'), true);
  assert.equal(isValidPatp('~dozzod-sampel-palnet'), true);
  assert.equal(isValidPatp('~sampel-palnet-dozzod-marzod'), true);
  assert.equal(isValidPatp('~sampel-palnet--dozzod-marzod-sampel-palnet'), true);

  assert.equal(isValidPatp('zod'), false);
  assert.equal(isValidPatp('~bad999'), false);
  assert.equal(isValidPatp('~invalid123'), false);
  assert.equal(isValidPatp('~foo-bar'), false);
  assert.equal(isValidPatp('~'), false);
  assert.equal(isValidPatp(''), false);
  assert.equal(isValidPatp(null), false);
});

test('Urbit bidirectional link attestation, outbound fact export, inbound post ingest and policy gate', () => {
  const member = createMemberIdentity({ label: 'Alice Steward' });
  const shipKp = generateEd25519Keypair();
  const ledger = makeInitializedLedgerWithMember(member);

  // Bidirectional ship link attestation
  const attestation = createShipLinkAttestation({
    memberIdentity: member,
    shipPatp: '~sampel-palnet',
    shipLife: 2,
    shipEd25519SeedHex: shipKp.seedHex,
    shipEd25519PubHex: shipKp.publicKeyHex,
    now: 1765160000
  });
  const verifiedAttestation = verifyShipLinkAttestation(attestation);
  assert.equal(verifiedAttestation.valid, true);
  assert.equal(verifiedAttestation.memberId, member.id);
  assert.equal(verifiedAttestation.shipPatp, '~sampel-palnet');

  // Tampering Commonwealth signature or ship signature must throw BridgeVerificationError
  assert.throws(
    () => verifyShipLinkAttestation({
      ...attestation,
      commonwealthSignature: '00'.repeat(64)
    }),
    BridgeVerificationError
  );
  assert.throws(
    () => verifyShipLinkAttestation({
      ...attestation,
      shipSignature: 'ff'.repeat(64)
    }),
    BridgeVerificationError
  );
  assert.throws(
    () => verifyShipLinkAttestation({
      ...attestation,
      shipEd25519Pub: generateEd25519Keypair().publicKeyHex
    }),
    BridgeVerificationError
  );

  // Opt-in public archive export -> Urbit %commonwealth-fact-v1 verified via raw 32-byte Ed25519
  const publicOptInEntry = makePublishedEntry(member, {
    appId: 'cw_archive',
    feedName: 'minutes',
    content: { text: 'Assembly minutes #12 approved.' },
    metadata: { visibility: 'public-archive', urbitBridgeOptIn: true }
  });
  const fact = exportEntryToUrbitFact(publicOptInEntry, {
    charterLedger: ledger,
    linkedShipPatp: '~sampel-palnet'
  });
  assert.equal(fact.mark, 'commonwealth-fact-v1');
  assert.equal(fact.linkedShipPatp, '~sampel-palnet');
  assert.equal(verifyUrbitFactSignature(fact), true);
  assert.equal(
    verifyUrbitFactSignature({
      ...fact,
      content: { text: 'Tampered minutes!' }
    }),
    false
  );

  // Inbound Urbit post -> Commonwealth verified attribution
  const inbound = createUrbitInboundPost({
    shipPatp: '~sampel-palnet',
    shipEd25519SeedHex: shipKp.seedHex,
    channelSlug: 'public-assembly',
    text: 'Greetings from ~sampel-palnet.',
    timestamp: 1765160123
  });
  const ingested = verifyAndIngestUrbitPost({
    post: inbound,
    shipLinkAttestations: [attestation]
  });
  assert.equal(ingested.memberId, member.id);
  assert.equal(ingested.shipPatp, '~sampel-palnet');
  assert.equal(ingested.commonwealthEd25519Pub, member.ed25519Pub);
  assert.equal(ingested.text, 'Greetings from ~sampel-palnet.');

  assert.throws(
    () => verifyAndIngestUrbitPost({
      post: { ...inbound, text: 'Forged post' },
      shipLinkAttestations: [attestation]
    }),
    BridgeVerificationError
  );

  // Strict privacy & opt-in policy gates
  const privateEntry = makePublishedEntry(member, {
    appId: 'cw_chat',
    metadata: { visibility: 'private', urbitBridgeOptIn: true }
  });
  assert.throws(
    () => exportEntryToUrbitFact(privateEntry),
    (err) => err instanceof BridgePolicyError && err.code === 'PRIVATE_ENTRY_URBIT_BRIDGE_FORBIDDEN'
  );

  const nonOptInEntry = makePublishedEntry(member, {
    appId: 'cw_archive',
    metadata: { visibility: 'public-archive', urbitBridgeOptIn: false }
  });
  assert.throws(
    () => exportEntryToUrbitFact(nonOptInEntry),
    (err) => err instanceof BridgePolicyError && err.code === 'PRIVATE_ENTRY_URBIT_BRIDGE_FORBIDDEN'
  );

  const mailEntry = makePublishedEntry(member, {
    appId: 'cw_mail',
    metadata: { visibility: 'public', urbitBridgeOptIn: true }
  });
  assert.throws(
    () => exportEntryToUrbitFact(mailEntry),
    (err) => err instanceof BridgePolicyError && err.code === 'PRIVATE_ENTRY_URBIT_BRIDGE_FORBIDDEN'
  );

  const nonIndexableEntry = makePublishedEntry(member, {
    appId: 'cw_archive',
    metadata: { visibility: 'public', nonIndexable: true, urbitBridgeOptIn: true }
  });
  assert.throws(
    () => exportEntryToUrbitFact(nonIndexableEntry),
    (err) => err instanceof BridgePolicyError && err.code === 'PRIVATE_ENTRY_URBIT_BRIDGE_FORBIDDEN'
  );

  // Companion Hoon source exists and is non-empty
  const hoonPath = path.join(__dirname, '..', 'urbit', 'desk', 'app', 'commonwealth-bridge.hoon');
  assert.equal(fs.existsSync(hoonPath), true);
  const hoonSource = fs.readFileSync(hoonPath, 'utf8');
  assert.ok(hoonSource.length > 500);
  assert.ok(hoonSource.includes('%link-member'));
  assert.ok(hoonSource.includes('%ingest-commonwealth-fact'));
  assert.ok(hoonSource.includes('veri-octs:ed:crypto'));
});

test('Nostr NIP-01 public bridge: export, cross-attestation verify, tamper detection and privacy guards', () => {
  const member = createMemberIdentity({ label: 'Bob Broadcaster' });
  const kp = deriveNostrKeypairFromMasterSeed(member.masterSeedHex);
  assert.match(kp.seckeyHex, /^[0-9a-f]{64}$/);
  assert.match(kp.pubkeyHex, /^[0-9a-f]{64}$/);
  assert.equal(schnorrGetPublicKey(kp.seckeyHex), kp.pubkeyHex);

  const publicEntry = makePublishedEntry(member, {
    appId: 'cw_bulletin',
    feedName: 'public-announcements',
    content: { text: 'Commonwealth Round 5 public notice.' },
    metadata: { visibility: 'public' }
  });

  const nostrEvent = exportPublicEntryToNostrEvent({
    publishedEntry: publicEntry,
    exporterMasterSeedHex: member.masterSeedHex,
    kind: 1,
    extraTags: [['t', 'commonwealth']]
  });
  assert.equal(nostrEvent.pubkey, kp.pubkeyHex);
  assert.equal(nostrEvent.kind, 1);
  assert.equal(nostrEvent.content, 'Commonwealth Round 5 public notice.');

  const verified = verifyNostrBridgedEvent(nostrEvent, {
    originalPublishedEntry: publicEntry
  });
  assert.equal(verified.valid, true);
  assert.equal(verified.commonwealthVerified, true);
  assert.equal(verified.authorId, member.id);
  assert.equal(verified.authorEd25519Pub, member.ed25519Pub);

  // Also verify public-archive visibility is allowed
  const archiveEntry = makePublishedEntry(member, {
    appId: 'cw_archive',
    content: 'Archived public resolution.',
    metadata: { visibility: 'public-archive' }
  });
  const archiveEvent = exportPublicEntryToNostrEvent({
    publishedEntry: archiveEntry,
    exporterMasterSeedHex: member.masterSeedHex
  });
  assert.equal(
    verifyNostrBridgedEvent(archiveEvent, { originalPublishedEntry: archiveEntry }).valid,
    true
  );

  // Tamper detection on content and sig
  assert.throws(
    () => verifyNostrBridgedEvent({ ...nostrEvent, content: 'Tampered announcement' }),
    BridgeVerificationError
  );
  assert.throws(
    () => verifyNostrBridgedEvent({ ...nostrEvent, sig: '00'.repeat(64) }),
    BridgeVerificationError
  );
  assert.throws(
    () => verifyNostrBridgedEvent(nostrEvent, {
      originalPublishedEntry: { ...publicEntry, content: { text: 'Mismatch' } }
    }),
    BridgeVerificationError
  );

  // Privacy & roster leak guards
  const nonIndexableEntry = makePublishedEntry(member, {
    appId: 'cw_forum',
    metadata: { visibility: 'public', nonIndexable: true }
  });
  assert.throws(
    () => exportPublicEntryToNostrEvent({
      publishedEntry: nonIndexableEntry,
      exporterMasterSeedHex: member.masterSeedHex
    }),
    (err) => err instanceof BridgePolicyError && err.code === 'NON_PUBLIC_NOSTR_EXPORT_FORBIDDEN'
  );

  const mailEntry = makePublishedEntry(member, {
    appId: 'cw_mail',
    metadata: { visibility: 'public' }
  });
  assert.throws(
    () => exportPublicEntryToNostrEvent({
      publishedEntry: mailEntry,
      exporterMasterSeedHex: member.masterSeedHex
    }),
    (err) => err instanceof BridgePolicyError && err.code === 'NON_PUBLIC_NOSTR_EXPORT_FORBIDDEN'
  );

  const inviteLeakEntry = makePublishedEntry(member, {
    appId: 'cw_bulletin',
    content: { text: 'Join with cw-invite:v0:deadbeef' },
    metadata: { visibility: 'public' }
  });
  assert.throws(
    () => exportPublicEntryToNostrEvent({
      publishedEntry: inviteLeakEntry,
      exporterMasterSeedHex: member.masterSeedHex
    }),
    (err) => err instanceof BridgePolicyError && err.code === 'NON_PUBLIC_NOSTR_EXPORT_FORBIDDEN'
  );

  const seedLeakEntry = makePublishedEntry(member, {
    appId: 'cw_bulletin',
    content: { masterSeedHex: member.masterSeedHex },
    metadata: { visibility: 'public' }
  });
  assert.throws(
    () => exportPublicEntryToNostrEvent({
      publishedEntry: seedLeakEntry,
      exporterMasterSeedHex: member.masterSeedHex
    }),
    (err) => err instanceof BridgePolicyError && err.code === 'NON_PUBLIC_NOSTR_EXPORT_FORBIDDEN'
  );
});
