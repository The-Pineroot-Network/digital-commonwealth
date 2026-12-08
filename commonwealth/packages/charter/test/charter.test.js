'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const charter = require('../index');

describe('@commonwealth/charter', () => {
  describe('1. Crypto primitives & official RFC vectors', () => {
    it('matches RFC 8032 Section 7.1 TEST 2 Ed25519 vector', () => {
      const seedHex = '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb';
      const expectedPubHex = '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c';
      const message = Buffer.from([0x72]);
      const expectedSigHex =
        '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da' +
        '085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00';

      const kp = charter.ed25519KeypairFromSeed(seedHex);
      assert.equal(kp.publicKeyHex, expectedPubHex);

      const sigHex = charter.signRawEd25519(message, kp.seedHex);
      assert.equal(sigHex, expectedSigHex);
      assert.equal(charter.verifyRawEd25519(message, sigHex, kp.publicKeyHex), true);
      assert.equal(charter.verifyRawEd25519(message, sigHex, kp.publicKeyDerHex), true);

      // Verify DER round-trip helpers
      assert.equal(charter.ed25519DerToRawPub(kp.publicKeyDerHex).toString('hex'), expectedPubHex);
      assert.equal(charter.ed25519DerToSeed(kp.privateKeyDerHex).toString('hex'), seedHex);
    });

    it('matches RFC 8439 Section 2.8.2 ChaCha20-Poly1305 AEAD vector', () => {
      const plaintext = Buffer.from(
        "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
        'ascii'
      );
      const key = Buffer.from(
        '808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f',
        'hex'
      );
      const nonce = Buffer.from('070000004041424344454647', 'hex');
      const aad = Buffer.from('50515253c0c1c2c3c4c5c6c7', 'hex');

      const expectedCiphertextHex =
        'd31a8d34648e60db7b86afbc53ef7ec2' +
        'a4aded51296e08fea9e2b5a736ee62d6' +
        '3dbea45e8ca9671282fafb69da92728b' +
        '1a71de0a9e060b2905d6a5b67ecd3b36' +
        '92ddbd7f2d778b8c9803aee328091b58' +
        'fab324e4fad675945585808b4831d7bc' +
        '3ff4def08e4b7a9de576d26586cec64b' +
        '6116';
      const expectedTagHex = '1ae10b594f09e26a7e902ecbd0600691';

      const sealed = charter.chacha20Poly1305Seal(key, nonce, plaintext, aad);
      assert.equal(sealed.toString('hex'), expectedCiphertextHex + expectedTagHex);

      const opened = charter.chacha20Poly1305Open(key, nonce, sealed, aad);
      assert.deepEqual(opened, plaintext);

      // Tampering or wrong AAD must throw
      assert.throws(() => charter.chacha20Poly1305Open(key, nonce, sealed, Buffer.from('00', 'hex')));
      const tampered = Buffer.from(sealed);
      tampered[0] ^= 0xff;
      assert.throws(() => charter.chacha20Poly1305Open(key, nonce, tampered, aad));
    });

    it('canonicalJson sorts keys deterministically and verifyRawEd25519 handles malformed inputs gracefully', () => {
      const a = { z: 1, a: { d: 4, b: undefined, c: 3 }, arr: [{ y: 2, x: 1 }] };
      const b = { arr: [{ x: 1, y: 2 }], a: { c: 3, d: 4 }, z: 1 };
      assert.equal(charter.canonicalJson(a), charter.canonicalJson(b));
      assert.equal(charter.sha256Hex(a), charter.sha256Hex(b));

      assert.equal(charter.verifyRawEd25519(Buffer.from('hi'), 'badhex', 'badkey'), false);
      assert.equal(charter.verifyRawEd25519(Buffer.from('hi'), '00'.repeat(64), '11'.repeat(10)), false);
      assert.equal(charter.verifyDomain('cw:test:v1', { x: 1 }, '00'.repeat(64), '11'.repeat(32)), false);
    });
  });

  describe('2. E2EE double-signed correspondence envelopes', () => {
    it('seals and opens correspondence envelopes and rejects tampering or wrong recipient', () => {
      const alice = charter.createMemberIdentity({ label: 'alice' });
      const bob = charter.createMemberIdentity({ label: 'bob' });
      const mallory = charter.createMemberIdentity({ label: 'mallory' });

      const envelope = charter.sealCorrespondenceEnvelope({
        sender: alice,
        recipientPublic: charter.publicIdentityView(bob),
        plaintext: 'Quorum drill scheduled for 19:00 UTC.',
        context: 'steward-channel'
      });

      const opened = charter.openCorrespondenceEnvelope(envelope, bob, alice.ed25519Pub);
      assert.equal(opened.plaintext, 'Quorum drill scheduled for 19:00 UTC.');
      assert.equal(opened.senderId, alice.id);
      assert.equal(opened.recipientId, bob.id);
      assert.equal(opened.context, 'steward-channel');

      // Wrong recipient identity fails decryption
      assert.throws(
        () => charter.openCorrespondenceEnvelope(
          { ...envelope, header: { ...envelope.header } },
          { ...mallory, id: bob.id },
          alice.ed25519Pub
        ),
        /unable to authenticate|Unsupported state|bad decrypt/i
      );

      // Outer signature tamper fails
      const badOuter = {
        ...envelope,
        outerSignature: 'ff'.repeat(64)
      };
      assert.throws(() => charter.openCorrespondenceEnvelope(badOuter, bob, alice.ed25519Pub), /outer/i);

      // Ciphertext tamper fails (invalidates outer sig AND AEAD tag)
      const cBuf = Buffer.from(envelope.ciphertextHex, 'hex');
      cBuf[0] ^= 0x01;
      const badCipher = {
        ...envelope,
        ciphertextHex: cBuf.toString('hex')
      };
      assert.throws(() => charter.openCorrespondenceEnvelope(badCipher, bob, alice.ed25519Pub));

      // Unexpected sender public key fails
      assert.throws(
        () => charter.openCorrespondenceEnvelope(envelope, bob, mallory.ed25519Pub),
        /mismatch/i
      );
    });
  });

  describe('3. Portable identity, bounded device subkeys & unlinkable personas', () => {
    it('exports/imports portable encrypted bundle and strips private keys in public view', () => {
      const alice = charter.createMemberIdentity({ label: 'alice-founding' });
      const pubView = charter.publicIdentityView(alice);

      assert.equal(pubView.id, alice.id);
      assert.equal(pubView.ed25519Pub, alice.ed25519Pub);
      assert.equal(pubView.x25519Pub, alice.x25519Pub);
      assert.equal(pubView.masterSeedHex, undefined);
      assert.equal(pubView.ed25519SeedHex, undefined);
      assert.equal(pubView.x25519Priv, undefined);

      const bundle = charter.exportPortableIdentityBundle(alice, 'correct horse battery staple');
      assert.throws(
        () => charter.importPortableIdentityBundle(bundle, 'wrong passphrase'),
        /unable to authenticate|Unsupported state|bad decrypt/i
      );

      const restored = charter.importPortableIdentityBundle(bundle, 'correct horse battery staple');
      assert.equal(restored.id, alice.id);
      assert.equal(restored.masterSeedHex, alice.masterSeedHex);
      assert.equal(restored.ed25519SeedHex, alice.ed25519SeedHex);
      assert.equal(restored.x25519Priv, alice.x25519Priv);
    });

    it('delegates bounded device subkeys and immediately revokes compromised devices while preserving master key', () => {
      const now = 1_760_000_000;
      const alice = charter.createMemberIdentity({ label: 'alice' });
      const laptop = charter.delegateDeviceSubkey(alice, {
        deviceId: 'laptop-01',
        scopes: ['channels:post', 'publishing:write'],
        expiresAt: now + 3600,
        now
      });

      const pubView = charter.publicIdentityView(alice);
      assert.equal(pubView.devices.length, 1);
      assert.equal(pubView.devices[0].deviceEd25519SeedHex, undefined);

      const postPayload = { room: 'town-square', text: 'Draft charter proposal' };
      const devSig = charter.signDomain('cw:channel:post:v1', postPayload, laptop.deviceEd25519SeedHex);

      // Valid action within scope & time window
      assert.equal(
        charter.verifyDeviceAction({
          masterEd25519Pub: alice.ed25519Pub,
          delegationCert: laptop.delegationCert,
          revocations: [],
          domain: 'cw:channel:post:v1',
          payload: postPayload,
          signature: devSig,
          requiredScope: 'channels:post',
          now: now + 100
        }),
        true
      );

      // Unauthorized scope rejected
      assert.equal(
        charter.verifyDeviceAction({
          masterEd25519Pub: alice.ed25519Pub,
          delegationCert: laptop.delegationCert,
          revocations: [],
          domain: 'cw:channel:post:v1',
          payload: postPayload,
          signature: devSig,
          requiredScope: 'steward:admin',
          now: now + 100
        }),
        false
      );

      // Expired delegation rejected
      assert.equal(
        charter.verifyDeviceAction({
          masterEd25519Pub: alice.ed25519Pub,
          delegationCert: laptop.delegationCert,
          revocations: [],
          domain: 'cw:channel:post:v1',
          payload: postPayload,
          signature: devSig,
          requiredScope: 'channels:post',
          now: now + 4000
        }),
        false
      );

      // Revoke compromised device immediately
      const revCert = charter.revokeDeviceSubkey(alice, {
        deviceId: 'laptop-01',
        reason: 'laptop stolen at airport',
        now: now + 200
      });

      assert.equal(
        charter.verifyDeviceAction({
          masterEd25519Pub: alice.ed25519Pub,
          delegationCert: laptop.delegationCert,
          revocations: [revCert],
          domain: 'cw:channel:post:v1',
          payload: postPayload,
          signature: devSig,
          requiredScope: 'channels:post',
          now: now + 250
        }),
        false
      );

      // Master identity remains fully valid after device revocation
      const masterSig = charter.signDomain('cw:master-alive:v1', { ok: true }, alice.ed25519SeedHex);
      assert.equal(charter.verifyDomain('cw:master-alive:v1', { ok: true }, masterSig, alice.ed25519Pub), true);
    });

    it('derives unlinkable deterministic HKDF personas across domains', () => {
      const alice = charter.createMemberIdentity({ label: 'alice' });
      const civic = charter.derivePersona(alice.masterSeedHex, 'civic-forum', 0);
      const civicAlt = charter.derivePersona(alice.masterSeedHex, 'civic-forum', 1);
      const whistle = charter.derivePersona(alice.masterSeedHex, 'ombudsman-report', 0);

      assert.notEqual(civic.ed25519Pub, alice.ed25519Pub);
      assert.notEqual(civic.ed25519Pub, civicAlt.ed25519Pub);
      assert.notEqual(civic.ed25519Pub, whistle.ed25519Pub);

      // Deterministic derivation
      const civicRepeat = charter.derivePersona(alice.masterSeedHex, 'civic-forum', 0);
      assert.deepEqual(civicRepeat, civic);

      const msg = { statement: 'Audit report attached' };
      const sig = charter.signWithPersona(whistle, msg);
      assert.equal(charter.verifyPersonaSignature(whistle.ed25519Pub, 'ombudsman-report', msg, sig), true);
      assert.equal(charter.verifyPersonaSignature(whistle.ed25519Pub, 'civic-forum', msg, sig), false);
    });
  });

  describe('4. GF(256) Shamir 2-of-3 social key recovery', () => {
    it('reconstructs a 32-byte master seed from any 2-of-3 shares and rejects invalid subsets', () => {
      const alice = charter.createMemberIdentity({ label: 'alice' });
      const shares = charter.splitSecretShamir(alice.masterSeedHex, 2, 3);
      assert.equal(shares.length, 3);

      const from12 = charter.combineSecretShamir([shares[0], shares[1]]).toString('hex');
      const from23 = charter.combineSecretShamir([shares[1], shares[2]]).toString('hex');
      const from13 = charter.combineSecretShamir([shares[0], shares[2]]).toString('hex');

      assert.equal(from12, alice.masterSeedHex);
      assert.equal(from23, alice.masterSeedHex);
      assert.equal(from13, alice.masterSeedHex);

      // Single share rejected
      assert.throws(() => charter.combineSecretShamir([shares[0]]), /At least 2 shares/);

      // Duplicate shares rejected
      assert.throws(() => charter.combineSecretShamir([shares[0], shares[0]]), /Duplicate/);

      // Tampered share bytes rejected by checksum
      const tamperedBuf = Buffer.from(shares[1].shareHex, 'hex');
      tamperedBuf[5] ^= 0x55;
      const tamperedShare = { ...shares[1], shareHex: tamperedBuf.toString('hex') };
      assert.throws(() => charter.combineSecretShamir([shares[0], tamperedShare]), /checksum/i);
    });
  });

  describe('5. Zero-PII single-use cw-invite:v0 packets', () => {
    it('creates, verifies, rejects PII, and enforces checksum, expiry, issuer trust & single-use replay', () => {
      const stewardA = charter.generateEd25519Keypair();
      const rogue = charter.generateEd25519Keypair();
      const charterPub = charter.sha256Hex('commonwealth-genesis');
      const now = 1_760_000_000;

      // Rejects PII in recipientHint
      assert.throws(
        () => charter.createInvitePacket({
          charterPub,
          issuerStewardId: 'steward-a',
          issuerSeedHex: stewardA.seedHex,
          recipientHint: 'alice@example.com',
          now
        }),
        (err) => err instanceof charter.InviteError && err.code === 'PII_NOT_ALLOWED'
      );

      assert.throws(
        () => charter.createInvitePacket({
          charterPub,
          issuerStewardId: 'steward-a',
          issuerSeedHex: stewardA.seedHex,
          recipientHint: '+1 (555) 234-5678',
          now
        }),
        (err) => err instanceof charter.InviteError && err.code === 'PII_NOT_ALLOWED'
      );

      const invite = charter.createInvitePacket({
        charterPub,
        issuerStewardId: 'steward-a',
        issuerSeedHex: stewardA.seedHex,
        operators: ['op-a', 'op-b'],
        ttlSeconds: 3600,
        recipientHint: 'fellow-bookbinder',
        now
      });
      assert.equal(invite.startsWith(charter.INVITE_PREFIX), true);

      const trusted = { 'steward-a': stewardA.publicKeyHex };
      const usedNonces = new Set();

      const decoded = charter.decodeAndVerifyInvite(invite, {
        trustedStewardPubs: trusted,
        usedNonces,
        now: now + 60
      });
      assert.equal(decoded.issuerStewardId, 'steward-a');
      assert.equal(decoded.charterPub, charterPub);
      assert.equal(decoded.recipientHint, 'fellow-bookbinder');

      // Single-use replay rejection
      usedNonces.add(decoded.nonce);
      assert.throws(
        () => charter.decodeAndVerifyInvite(invite, { trustedStewardPubs: trusted, usedNonces, now: now + 61 }),
        (err) => err instanceof charter.InviteError && err.code === 'TOKEN_ALREADY_USED' && Boolean(err.recoveryHint)
      );

      // Prefix error
      assert.throws(
        () => charter.decodeAndVerifyInvite('bad-prefix:123', { trustedStewardPubs: trusted, now }),
        (err) => err instanceof charter.InviteError && err.code === 'MALFORMED_PREFIX' && Boolean(err.recoveryHint)
      );

      // Checksum corruption
      const corrupted = invite.slice(0, -1) + (invite.endsWith('0') ? '1' : '0');
      assert.throws(
        () => charter.decodeAndVerifyInvite(corrupted, { trustedStewardPubs: trusted, now }),
        (err) => err instanceof charter.InviteError && err.code === 'CHECKSUM_MISMATCH' && Boolean(err.recoveryHint)
      );

      // Expiry rejection
      assert.throws(
        () => charter.decodeAndVerifyInvite(invite, { trustedStewardPubs: trusted, now: now + 3601 }),
        (err) => err instanceof charter.InviteError && err.code === 'EXPIRED_INVITE' && Boolean(err.recoveryHint)
      );

      // Untrusted issuer rejection
      const rogueInvite = charter.createInvitePacket({
        charterPub,
        issuerStewardId: 'steward-a',
        issuerSeedHex: rogue.seedHex,
        now
      });
      assert.throws(
        () => charter.decodeAndVerifyInvite(rogueInvite, { trustedStewardPubs: trusted, now }),
        (err) => err instanceof charter.InviteError && err.code === 'UNTRUSTED_ISSUER' && Boolean(err.recoveryHint)
      );
    });
  });

  describe('6. 2-of-3 CharterLedger governance, founder rotation & dissent protection', () => {
    it('executes full 2-of-3 lifecycle, founder loss rotation, dissent protection, due-process revocation & app manifests', () => {
      const stewardA = charter.generateEd25519Keypair();
      const stewardB = charter.generateEd25519Keypair();
      const stewardC = charter.generateEd25519Keypair();
      const stewardD = charter.generateEd25519Keypair();

      const memberAlice = charter.createMemberIdentity({ label: 'alice' });
      const memberBob = charter.createMemberIdentity({ label: 'bob' });

      const genesisStewards = {
        'steward-a': stewardA.publicKeyHex,
        'steward-b': stewardB.publicKeyHex,
        'steward-c': stewardC.publicKeyHex
      };
      const charterPub = charter.sha256Hex(genesisStewards);
      const t0 = 1_760_000_000;

      // Single signature cannot establish 2-of-3 genesis
      const badGenesis = charter.createSignedCharterOp({
        opId: 'op-bad-genesis',
        seq: 1,
        timestamp: t0,
        type: 'GENESIS',
        payload: {
          commonwealthName: 'Digital Commonwealth',
          threshold: 2,
          stewards: genesisStewards,
          charterPub
        },
        signers: [{ stewardId: 'steward-a', seedHex: stewardA.seedHex }]
      });
      assert.throws(
        () => new charter.CharterLedger().applyEntry(badGenesis),
        charter.GovernanceThresholdError
      );

      // Valid 2-of-3 genesis
      const op1 = charter.createSignedCharterOp({
        opId: 'op-001',
        seq: 1,
        timestamp: t0,
        type: 'GENESIS',
        payload: {
          commonwealthName: 'Digital Commonwealth',
          threshold: 2,
          stewards: genesisStewards,
          charterPub
        },
        signers: [
          { stewardId: 'steward-a', seedHex: stewardA.seedHex },
          { stewardId: 'steward-b', seedHex: stewardB.seedHex }
        ]
      });

      // Founder A is lost; surviving Operator B + Operator C rotate out steward-a for steward-d
      const op2 = charter.createSignedCharterOp({
        opId: 'op-002',
        seq: 2,
        timestamp: t0 + 100,
        type: 'ROTATE_STEWARD',
        payload: {
          removeStewardId: 'steward-a',
          addStewardId: 'steward-d',
          addStewardPub: stewardD.publicKeyHex
        },
        signers: [
          { stewardId: 'steward-b', seedHex: stewardB.seedHex },
          { stewardId: 'steward-c', seedHex: stewardC.seedHex }
        ]
      });

      // Post-founder admission using a single-use invite issued by newly seated steward-d
      const inviteAlice = charter.createInvitePacket({
        charterPub,
        issuerStewardId: 'steward-d',
        issuerSeedHex: stewardD.seedHex,
        operators: ['steward-b', 'steward-c', 'steward-d'],
        now: t0 + 150
      });

      const op3 = charter.createSignedCharterOp({
        opId: 'op-003',
        seq: 3,
        timestamp: t0 + 200,
        type: 'ADMIT_MEMBER',
        payload: {
          memberId: memberAlice.id,
          label: memberAlice.label,
          ed25519Pub: memberAlice.ed25519Pub,
          x25519Pub: memberAlice.x25519Pub,
          inviteCode: inviteAlice
        },
        signers: [{ stewardId: 'steward-b', seedHex: stewardB.seedHex }]
      });

      // Direct 2-of-3 co-signed admission of Bob (with steward-c + steward-d)
      const op4 = charter.createSignedCharterOp({
        opId: 'op-004',
        seq: 4,
        timestamp: t0 + 250,
        type: 'ADMIT_MEMBER',
        payload: {
          memberId: memberBob.id,
          label: memberBob.label,
          ed25519Pub: memberBob.ed25519Pub,
          x25519Pub: memberBob.x25519Pub
        },
        signers: [
          { stewardId: 'steward-c', seedHex: stewardC.seedHex },
          { stewardId: 'steward-d', seedHex: stewardD.seedHex }
        ]
      });

      // Grant publishing:write scope to Alice
      const op5 = charter.createSignedCharterOp({
        opId: 'op-005',
        seq: 5,
        timestamp: t0 + 300,
        type: 'GRANT_SCOPE',
        payload: { memberId: memberAlice.id, scope: 'publishing:write' },
        signers: [
          { stewardId: 'steward-b', seedHex: stewardB.seedHex },
          { stewardId: 'steward-d', seedHex: stewardD.seedHex }
        ]
      });

      // Non-gatekept community app manifest registered by Alice without steward signatures
      const manifestCore = {
        appId: 'town-bulletin',
        version: '0.1.0',
        pearLink: 'pear://example-town-bulletin-key',
        bundleSha256: charter.sha256Hex('bundle-bytes-v0.1.0'),
        authorMemberId: memberAlice.id,
        requestedScopes: ['channels:read']
      };
      const manifestSig = charter.signDomain('cw:app-manifest:v1', manifestCore, memberAlice.ed25519SeedHex);
      const op6 = charter.createSignedCharterOp({
        opId: 'op-006',
        seq: 6,
        timestamp: t0 + 350,
        type: 'REGISTER_APP_MANIFEST',
        payload: {
          ...manifestCore,
          authorSignature: manifestSig
        },
        signers: []
      });

      // Deterministic out-of-order reduction across nodes produces identical state
      const ledgerA = charter.CharterLedger.fromEntries([op1, op2, op3, op4, op5, op6]);
      const ledgerB = charter.CharterLedger.fromEntries([op6, op3, op5, op1, op4, op2]);
      assert.deepEqual(ledgerA.snapshot(), ledgerB.snapshot());

      assert.equal(ledgerA.getActiveStewards()['steward-a'], undefined);
      assert.equal(ledgerA.getActiveStewards()['steward-d'], stewardD.publicKeyHex);
      assert.equal(ledgerA.isActiveMember(memberAlice.id), true);
      assert.equal(ledgerA.hasScope(memberAlice.id, 'publishing:write'), true);
      assert.equal(ledgerA.getAppManifests().length, 1);

      // Single-use invite replay rejected on ledger
      const opReplay = charter.createSignedCharterOp({
        opId: 'op-replay',
        seq: 7,
        timestamp: t0 + 360,
        type: 'ADMIT_MEMBER',
        payload: {
          memberId: 'charlie-clone',
          label: 'charlie',
          ed25519Pub: charter.generateEd25519Keypair().publicKeyHex,
          x25519Pub: charter.generateX25519Keypair().publicKeyHex,
          inviteCode: inviteAlice
        },
        signers: [{ stewardId: 'steward-d', seedHex: stewardD.seedHex }]
      });
      assert.throws(
        () => ledgerA.applyEntry(opReplay),
        (err) => err instanceof charter.InviteError && err.code === 'TOKEN_ALREADY_USED'
      );

      // Bob lacks publishing:write -> REGISTER_APP_MANIFEST rejected
      const bobManifestCore = {
        appId: 'bob-app',
        version: '0.1.0',
        pearLink: 'pear://bob-app',
        bundleSha256: charter.sha256Hex('bob'),
        authorMemberId: memberBob.id,
        requestedScopes: []
      };
      const opBobApp = charter.createSignedCharterOp({
        opId: 'op-bob-app',
        seq: 7,
        timestamp: t0 + 370,
        type: 'REGISTER_APP_MANIFEST',
        payload: {
          ...bobManifestCore,
          authorSignature: charter.signDomain('cw:app-manifest:v1', bobManifestCore, memberBob.ed25519SeedHex)
        },
        signers: []
      });
      assert.throws(() => ledgerA.applyEntry(opBobApp), charter.CharterInvariantError);

      // Dissent censorship attempt throws CharterInvariantError even with 2-of-3 co-steward signatures
      const opCensor = charter.createSignedCharterOp({
        opId: 'op-censor',
        seq: 7,
        timestamp: t0 + 400,
        type: 'REVOKE_MEMBERSHIP',
        payload: {
          memberId: memberBob.id,
          ruleCitation: 'Charter Policy 9.9',
          evidenceDigest: charter.sha256Hex('forum-post-42'),
          appealWindowSeconds: 86400,
          reasonSummary: 'Public criticism and disagreement with founder priorities'
        },
        signers: [
          { stewardId: 'steward-b', seedHex: stewardB.seedHex },
          { stewardId: 'steward-c', seedHex: stewardC.seedHex }
        ]
      });
      assert.throws(() => ledgerA.applyEntry(opCensor), charter.CharterInvariantError);
      assert.equal(ledgerA.isActiveMember(memberBob.id), true);

      // Proper due-process revocation revokes Commonwealth privileges while personal key remains independent
      const personalMsg = { statement: 'I retain my own portable identity outside this community.' };
      const bobPersonalSig = charter.signDomain('cw:personal:v1', personalMsg, memberBob.ed25519SeedHex);

      const opDueRevoke = charter.createSignedCharterOp({
        opId: 'op-revoke-bob',
        seq: 7,
        timestamp: t0 + 500,
        type: 'REVOKE_MEMBERSHIP',
        payload: {
          memberId: memberBob.id,
          ruleCitation: 'Charter Conduct Section 4.2 (Spam Flooding)',
          evidenceDigest: charter.sha256Hex('flood-log-sha256'),
          appealWindowSeconds: 172800,
          reasonSummary: 'Automated flood exceeding channel rate limits after two warnings'
        },
        signers: [
          { stewardId: 'steward-b', seedHex: stewardB.seedHex },
          { stewardId: 'steward-d', seedHex: stewardD.seedHex }
        ]
      });
      ledgerA.applyEntry(opDueRevoke);

      assert.equal(ledgerA.isActiveMember(memberBob.id), false);
      assert.equal(ledgerA.hasScope(memberBob.id, 'channels:post'), false);
      // Personal Ed25519 signatures still verify independently of Commonwealth revocation
      assert.equal(
        charter.verifyDomain('cw:personal:v1', personalMsg, bobPersonalSig, memberBob.ed25519Pub),
        true
      );

      // Reinstate Bob via due-process appeal resolution
      const opReinstate = charter.createSignedCharterOp({
        opId: 'op-reinstate-bob',
        seq: 8,
        timestamp: t0 + 600,
        type: 'REINSTATE_MEMBERSHIP',
        payload: {
          memberId: memberBob.id,
          ruleCitation: 'Charter Appeals Section 6.1',
          evidenceDigest: charter.sha256Hex('appeal-remediation-proof'),
          appealWindowSeconds: 86400,
          reasonSummary: 'Rate-limiting bot misconfiguration remediated on appeal',
          scopes: ['channels:post']
        },
        signers: [
          { stewardId: 'steward-c', seedHex: stewardC.seedHex },
          { stewardId: 'steward-d', seedHex: stewardD.seedHex }
        ]
      });
      ledgerA.applyEntry(opReinstate);
      assert.equal(ledgerA.isActiveMember(memberBob.id), true);
      assert.equal(ledgerA.hasScope(memberBob.id, 'channels:post'), true);

      // Member self-revocation of scope
      const opSelfRevokeScope = charter.createSignedCharterOp({
        opId: 'op-self-revoke-scope',
        seq: 9,
        timestamp: t0 + 650,
        type: 'REVOKE_SCOPE',
        payload: { memberId: memberBob.id, scope: 'channels:post' },
        signers: [{ stewardId: memberBob.id, seedHex: memberBob.ed25519SeedHex }]
      });
      ledgerA.applyEntry(opSelfRevokeScope);
      assert.equal(ledgerA.hasScope(memberBob.id, 'channels:post'), false);
      assert.equal(ledgerA.getAuditLog().length, 9);
    });
  });
});
