'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  importPortableIdentityBundle,
  CharterLedger,
  createSignedCharterOp
} = require('../../packages/charter');
const { runCli } = require('../cw');
const {
  UsabilityValidationError,
  validateAndNormalizeUsabilityRecord
} = require('../test12_recorder');

function createBufferedIo() {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: { write: (chunk) => { out += String(chunk); } },
      stderr: { write: (chunk) => { err += String(chunk); } }
    },
    get stdout() {
      return out;
    },
    get stderr() {
      return err;
    }
  };
}

async function execCli(args) {
  const buf = createBufferedIo();
  const exitCode = await runCli(args, buf.io);
  return { exitCode, stdout: buf.stdout, stderr: buf.stderr };
}

test('full CLI workflow: init-stewards -> contact-verify -> invite -> onboard -> replay rejected -> recover shares 1 & 3', async (t) => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-cli-workflow-'));
  t.after(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const stewardsDir = path.join(workDir, 'stewards-root');
  const memberDir = path.join(workDir, 'member-alice');
  const replayDir = path.join(workDir, 'member-replay');
  const recoveredDir = path.join(workDir, 'member-recovered');

  // DNS hostnames in bootstrap must be rejected
  const dnsReject = await execCli([
    'init-stewards',
    '--dir',
    path.join(workDir, 'bad-dns'),
    '--bootstrap',
    'bootstrap.example.org:49737',
    '--json'
  ]);
  assert.notEqual(dnsReject.exitCode, 0);

  // 1. init-stewards (explicit 2-of-3 co-steward setup)
  const initRes = await execCli([
    'init-stewards',
    '--dir',
    stewardsDir,
    '--name',
    'Test Commonwealth',
    '--bootstrap',
    '127.0.0.1:49737,[::1]:49738',
    '--stewards',
    '3',
    '--threshold',
    '2',
    '--json'
  ]);
  assert.equal(initRes.exitCode, 0, initRes.stderr);
  const initJson = JSON.parse(initRes.stdout);
  assert.equal(initJson.ok, true);
  assert.equal(initJson.threshold, 2);
  assert.deepEqual(Object.keys(initJson.stewards).sort(), ['steward-a', 'steward-b', 'steward-c']);
  assert.deepEqual(initJson.bootstrapEndpoints, ['127.0.0.1:49737', '[::1]:49738']);

  const stewardsSubStat = await fs.stat(path.join(stewardsDir, 'stewards'));
  assert.equal(stewardsSubStat.mode & 0o777, 0o700);

  // 2. contact-verify
  const verifyRes = await execCli([
    'contact-verify',
    '--bundle',
    path.join(stewardsDir, 'contact-bundle.json'),
    '--json'
  ]);
  assert.equal(verifyRes.exitCode, 0, verifyRes.stderr);
  const verifyJson = JSON.parse(verifyRes.stdout);
  assert.equal(verifyJson.valid, true);
  assert.equal(verifyJson.charterPubHex, initJson.charterPub);

  // 3. invite
  const inviteRes = await execCli([
    'invite',
    '--dir',
    stewardsDir,
    '--steward',
    'steward-a',
    '--ttl',
    '3600',
    '--hint',
    'participant-alice',
    '--json'
  ]);
  assert.equal(inviteRes.exitCode, 0, inviteRes.stderr);
  const inviteJson = JSON.parse(inviteRes.stdout);
  assert.equal(inviteJson.ok, true);
  assert.equal(inviteJson.issuerStewardId, 'steward-a');
  assert.ok(inviteJson.code.startsWith('cw-invite:v0:'));

  // 4. onboard (with --stewards-dir to record ADMIT_MEMBER & consume nonce)
  const passphrase = 'correct-horse-battery-staple';
  const onboardRes = await execCli([
    'onboard',
    '--dir',
    memberDir,
    '--label',
    'alice',
    '--invite',
    inviteJson.code,
    '--passphrase',
    passphrase,
    '--stewards-dir',
    stewardsDir,
    '--json'
  ]);
  assert.equal(onboardRes.exitCode, 0, onboardRes.stderr);
  const onboardJson = JSON.parse(onboardRes.stdout);
  assert.equal(onboardJson.ok, true);
  assert.equal(onboardJson.admittedToLedger, true);
  assert.equal(onboardJson.shareFiles.length, 3);

  const memberDirStat = await fs.stat(memberDir);
  assert.equal(memberDirStat.mode & 0o777, 0o700);

  const ledgerFile = JSON.parse(
    await fs.readFile(path.join(stewardsDir, 'charter-ledger.json'), 'utf8')
  );
  const ledger = CharterLedger.fromEntries(ledgerFile.entries);
  assert.equal(ledger.isActiveMember(onboardJson.id), true);

  // 5. replay of same cw-invite:v0 must be rejected
  const replayRes = await execCli([
    'onboard',
    '--dir',
    replayDir,
    '--label',
    'mallory',
    '--invite',
    inviteJson.code,
    '--passphrase',
    'another-passphrase',
    '--stewards-dir',
    stewardsDir,
    '--json'
  ]);
  assert.notEqual(replayRes.exitCode, 0);
  const replayErr = JSON.parse(replayRes.stderr);
  assert.equal(replayErr.error.code, 'TOKEN_ALREADY_USED');

  // 6. recover from Shamir shares 1 & 3 reproduces exact id and ed25519Pub
  const recoverRes = await execCli([
    'recover',
    '--share1',
    path.join(memberDir, 'shamir-share-1.json'),
    '--share2',
    path.join(memberDir, 'shamir-share-3.json'),
    '--label',
    'alice',
    '--out',
    recoveredDir,
    '--passphrase',
    'new-device-passphrase',
    '--json'
  ]);
  assert.equal(recoverRes.exitCode, 0, recoverRes.stderr);
  const recoverJson = JSON.parse(recoverRes.stdout);
  assert.equal(recoverJson.id, onboardJson.id);
  assert.equal(recoverJson.ed25519Pub, onboardJson.ed25519Pub);
  assert.equal(recoverJson.x25519Pub, onboardJson.x25519Pub);

  const recoveredBundleRaw = JSON.parse(
    await fs.readFile(path.join(recoveredDir, 'identity.encrypted.json'), 'utf8')
  );
  const imported = importPortableIdentityBundle(recoveredBundleRaw, 'new-device-passphrase');
  assert.equal(imported.id, onboardJson.id);
  assert.equal(imported.ed25519Pub, onboardJson.ed25519Pub);
});

test('backup and restore CLI roundtrip and wrong passphrase rejection', async (t) => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-cli-backup-'));
  t.after(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const srcDir = path.join(workDir, 'operator-state');
  const nestedDir = path.join(srcDir, 'nested');
  await fs.mkdir(nestedDir, { recursive: true });
  await fs.writeFile(path.join(srcDir, 'charter.json'), '{"hello":"world"}\n', 'utf8');
  await fs.writeFile(path.join(nestedDir, 'feed.bin'), Buffer.from([1, 2, 3, 4, 5]));

  const archivePath = path.join(workDir, 'operator-b.cwbackup');
  const restoreDir = path.join(workDir, 'restored-state');
  const failDir = path.join(workDir, 'failed-restore');

  const backupRes = await execCli([
    'backup',
    '--source',
    srcDir,
    '--out',
    archivePath,
    '--passphrase',
    'cold-backup-secret-123',
    '--operator',
    'operator-b',
    '--json'
  ]);
  assert.equal(backupRes.exitCode, 0, backupRes.stderr);
  const backupJson = JSON.parse(backupRes.stdout);
  assert.equal(backupJson.ok, true);
  assert.equal(backupJson.operatorId, 'operator-b');
  assert.ok(backupJson.bytes > 0);

  const wrongRes = await execCli([
    'restore',
    '--in',
    archivePath,
    '--target',
    failDir,
    '--passphrase',
    'wrong-passphrase',
    '--json'
  ]);
  assert.notEqual(wrongRes.exitCode, 0);
  const wrongErr = JSON.parse(wrongRes.stderr);
  assert.equal(wrongErr.error.code, 'DECRYPTION_FAILED');

  const restoreRes = await execCli([
    'restore',
    '--in',
    archivePath,
    '--target',
    restoreDir,
    '--passphrase',
    'cold-backup-secret-123',
    '--json'
  ]);
  assert.equal(restoreRes.exitCode, 0, restoreRes.stderr);
  const restoreJson = JSON.parse(restoreRes.stdout);
  assert.equal(restoreJson.ok, true);
  assert.equal(restoreJson.fileCount, 2);

  assert.equal(
    await fs.readFile(path.join(restoreDir, 'charter.json'), 'utf8'),
    '{"hello":"world"}\n'
  );
  assert.deepEqual(
    await fs.readFile(path.join(restoreDir, 'nested', 'feed.bin')),
    Buffer.from([1, 2, 3, 4, 5])
  );
});

test('record-test12 validates PII-free consenting observation and enforces privacy and 300s rules', async (t) => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-cli-test12-'));
  t.after(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const validObs = {
    participantAlias: 'participant-01',
    profile: 'pear-hypercore',
    consentObtained: true,
    startedAt: 1000,
    completedAt: 1245,
    verifiedPublicGreeting: true,
    verifiedEncryptedReply: true,
    terminalOrConfigSteps: 3,
    blocks: [
      {
        stepName: 'redeem-invite',
        durationSeconds: 45,
        observerIntervened: false,
        promptOrConcept: ''
      }
    ],
    errorRecoveryNotes: 'Recovered smoothly after re-entering passphrase.',
    qualitativeFeedback: 'Clear single-page instructions.'
  };

  const inPath = path.join(workDir, 'obs-valid.json');
  const outPath = path.join(workDir, 'obs-sanitized.json');
  await fs.writeFile(inPath, JSON.stringify(validObs), 'utf8');

  const okRes = await execCli(['record-test12', '--in', inPath, '--out', outPath, '--json']);
  assert.equal(okRes.exitCode, 0, okRes.stderr);
  const okJson = JSON.parse(okRes.stdout);
  assert.equal(okJson.elapsedSeconds, 245);
  assert.equal(okJson.unassistedCompletion, true);
  assert.match(okJson.recordSha256, /^[0-9a-f]{64}$/);

  const saved = JSON.parse(await fs.readFile(outPath, 'utf8'));
  assert.equal(saved.recordSha256, okJson.recordSha256);

  // Missing consent rejected via CLI
  const noConsentPath = path.join(workDir, 'no-consent.json');
  await fs.writeFile(
    noConsentPath,
    JSON.stringify({ ...validObs, consentObtained: false }),
    'utf8'
  );
  const noConsentRes = await execCli([
    'record-test12',
    '--in',
    noConsentPath,
    '--out',
    path.join(workDir, 'out-fail-1.json'),
    '--json'
  ]);
  assert.notEqual(noConsentRes.exitCode, 0);
  assert.equal(JSON.parse(noConsentRes.stderr).error.code, 'CONSENT_REQUIRED');

  // Leaked email, IPv4, IPv6, home path PII and forbidden keys rejected
  const piiSamples = [
    { ...validObs, email: 'alice@example.org' },
    { ...validObs, fullName: 'Alice Example' },
    { ...validObs, qualitativeFeedback: 'Contacted alice@example.org for help' },
    { ...validObs, errorRecoveryNotes: 'Node IP was 198.51.100.42 during test' },
    { ...validObs, errorRecoveryNotes: 'Bound to 2001:db8::1 on local interface' },
    { ...validObs, errorRecoveryNotes: 'Saved file under /home/alice/commonwealth' },
    { ...validObs, errorRecoveryNotes: 'Saved file under C:\\Users\\alice\\Documents' }
  ];

  for (const sample of piiSamples) {
    assert.throws(
      () => validateAndNormalizeUsabilityRecord(sample),
      (err) => err instanceof UsabilityValidationError && err.code === 'PII_DETECTED'
    );
  }

  // CLI rejection on leaked PII
  const piiPath = path.join(workDir, 'pii.json');
  await fs.writeFile(
    piiPath,
    JSON.stringify({ ...validObs, qualitativeFeedback: 'Saw 192.0.2.15 in logs' }),
    'utf8'
  );
  const piiCliRes = await execCli([
    'record-test12',
    '--in',
    piiPath,
    '--out',
    path.join(workDir, 'out-fail-2.json'),
    '--json'
  ]);
  assert.notEqual(piiCliRes.exitCode, 0);
  assert.equal(JSON.parse(piiCliRes.stderr).error.code, 'PII_DETECTED');

  // Premature observer intervention (<= 300s) rejected
  const prematurePath = path.join(workDir, 'premature.json');
  await fs.writeFile(
    prematurePath,
    JSON.stringify({
      ...validObs,
      blocks: [
        {
          stepName: 'paste-invite',
          durationSeconds: 300,
          observerIntervened: true,
          promptOrConcept: 'Explained invite code format'
        }
      ]
    }),
    'utf8'
  );
  const prematureRes = await execCli([
    'record-test12',
    '--in',
    prematurePath,
    '--out',
    path.join(workDir, 'out-fail-3.json'),
    '--json'
  ]);
  assert.notEqual(prematureRes.exitCode, 0);
  assert.equal(JSON.parse(prematureRes.stderr).error.code, 'PREMATURE_OBSERVER_INTERVENTION');

  // Block > 300s without promptOrConcept rejected
  assert.throws(
    () =>
      validateAndNormalizeUsabilityRecord({
        ...validObs,
        blocks: [
          {
            stepName: 'shamir-split',
            durationSeconds: 305,
            observerIntervened: true,
            promptOrConcept: '   '
          }
        ]
      }),
    (err) => err instanceof UsabilityValidationError && err.code === 'MISSING_BLOCK_PROMPT_OR_CONCEPT'
  );

  // Block > 300s WITH promptOrConcept and observerIntervened=true is valid and sets unassistedCompletion=false
  const assisted = validateAndNormalizeUsabilityRecord({
    ...validObs,
    blocks: [
      {
        stepName: 'shamir-split',
        durationSeconds: 320,
        observerIntervened: true,
        promptOrConcept: 'Clarified meaning of 2-of-3 recovery share distribution'
      }
    ]
  });
  assert.equal(assisted.unassistedCompletion, false);
  assert.equal(assisted.interventionCount, 1);
});

test('cw.js executable invocation via child_process.execFileSync', async (t) => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-cli-exec-'));
  t.after(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const cwPath = path.resolve(__dirname, '..', 'cw.js');
  const cwStat = await fs.stat(cwPath);
  assert.equal(cwStat.mode & 0o111, 0o111, 'cw.js must have executable permissions');

  const outDir = path.join(workDir, 'stewards');
  const stdout = execFileSync(
    process.execPath,
    [cwPath, 'init-stewards', '--dir', outDir, '--name', 'Subprocess Test', '--json'],
    { encoding: 'utf8' }
  );

  const parsed = JSON.parse(stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.commonwealthName, 'Subprocess Test');
  assert.deepEqual(parsed.bootstrapEndpoints, ['127.0.0.1:49737']);
});

test('default 1-of-1 founder-steward init-stewards, single-steward invite and --fork-from community fork', async (t) => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-cli-fork-'));
  t.after(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const founderDir = path.join(workDir, 'founder-stewards');
  const multiDir = path.join(workDir, 'multi-stewards');
  const aliceDir = path.join(workDir, 'member-alice');
  const bobDir = path.join(workDir, 'member-bob');
  const forkDir = path.join(workDir, 'forked-stewards');

  // 1. Default 1-of-1 founder-steward init-stewards
  const founderRes = await execCli([
    'init-stewards',
    '--dir',
    founderDir,
    '--name',
    'Founder Net',
    '--bootstrap',
    '127.0.0.1:49737',
    '--json'
  ]);
  assert.equal(founderRes.exitCode, 0, founderRes.stderr);
  const founderJson = JSON.parse(founderRes.stdout);
  assert.equal(founderJson.ok, true);
  assert.equal(founderJson.threshold, 1);
  assert.deepEqual(Object.keys(founderJson.stewards), ['steward-a']);

  // 2. invite omits --steward cleanly when 1 steward is active
  const inviteAliceRes = await execCli([
    'invite',
    '--dir',
    founderDir,
    '--hint',
    'founding-member',
    '--json'
  ]);
  assert.equal(inviteAliceRes.exitCode, 0, inviteAliceRes.stderr);
  const inviteAliceJson = JSON.parse(inviteAliceRes.stdout);
  assert.equal(inviteAliceJson.ok, true);
  assert.equal(inviteAliceJson.issuerStewardId, 'steward-a');

  // Verify invite without --steward fails on a 3-steward directory
  const multiInitRes = await execCli([
    'init-stewards',
    '--dir',
    multiDir,
    '--name',
    'Multi Net',
    '--stewards',
    '3',
    '--json'
  ]);
  assert.equal(multiInitRes.exitCode, 0, multiInitRes.stderr);
  const multiInviteFail = await execCli([
    'invite',
    '--dir',
    multiDir,
    '--hint',
    'ambiguous',
    '--json'
  ]);
  assert.notEqual(multiInviteFail.exitCode, 0);

  // 3. Onboard alice and bob, then revoke bob on founderDir
  const onboardAliceRes = await execCli([
    'onboard',
    '--dir',
    aliceDir,
    '--label',
    'alice',
    '--invite',
    inviteAliceJson.code,
    '--passphrase',
    'alice-passphrase-123',
    '--stewards-dir',
    founderDir,
    '--json'
  ]);
  assert.equal(onboardAliceRes.exitCode, 0, onboardAliceRes.stderr);
  const aliceJson = JSON.parse(onboardAliceRes.stdout);

  const inviteBobRes = await execCli([
    'invite',
    '--dir',
    founderDir,
    '--hint',
    'second-member',
    '--json'
  ]);
  assert.equal(inviteBobRes.exitCode, 0, inviteBobRes.stderr);
  const inviteBobJson = JSON.parse(inviteBobRes.stdout);

  const onboardBobRes = await execCli([
    'onboard',
    '--dir',
    bobDir,
    '--label',
    'bob',
    '--invite',
    inviteBobJson.code,
    '--passphrase',
    'bob-passphrase-456',
    '--stewards-dir',
    founderDir,
    '--json'
  ]);
  assert.equal(onboardBobRes.exitCode, 0, onboardBobRes.stderr);
  const bobJson = JSON.parse(onboardBobRes.stdout);

  const founderLedgerPath = path.join(founderDir, 'charter-ledger.json');
  const founderLedgerData = JSON.parse(await fs.readFile(founderLedgerPath, 'utf8'));
  const stewardASecret = JSON.parse(
    await fs.readFile(path.join(founderDir, 'stewards', 'steward-a.json'), 'utf8')
  );
  const revokeOp = createSignedCharterOp({
    seq: founderLedgerData.entries.length,
    type: 'REVOKE_MEMBERSHIP',
    payload: {
      memberId: bobJson.id,
      ruleCitation: 'Charter Section 4.2 (Spam Flooding)',
      evidenceDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000001',
      reasonSummary: 'Confirmed automated flood abuse on test channel',
      appealWindowSeconds: 86400
    },
    signers: [{ stewardId: 'steward-a', seedHex: stewardASecret.seedHex }]
  });
  const updatedEntries = [...founderLedgerData.entries, revokeOp];
  const updatedFounderLedger = CharterLedger.fromEntries(updatedEntries);
  await fs.writeFile(
    founderLedgerPath,
    JSON.stringify(
      {
        version: 1,
        entries: updatedEntries,
        snapshot: updatedFounderLedger.snapshot()
      },
      null,
      2
    ),
    'utf8'
  );

  // 4. Community fork carrying over only active members
  const forkRes = await execCli([
    'init-stewards',
    '--dir',
    forkDir,
    '--name',
    'Forked Net',
    '--bootstrap',
    '127.0.0.1:49740',
    '--fork-from',
    founderLedgerPath,
    '--json'
  ]);
  assert.equal(forkRes.exitCode, 0, forkRes.stderr);
  const forkJson = JSON.parse(forkRes.stdout);

  // 5. Verify forked charter identity and carried-over active membership
  assert.equal(forkJson.ok, true);
  assert.equal(forkJson.forkedMembersCount, 1);
  assert.equal(forkJson.forkedFromCharterPub, founderJson.charterPub);
  assert.notEqual(forkJson.charterPub, founderJson.charterPub);

  const forkedLedgerData = JSON.parse(
    await fs.readFile(path.join(forkDir, 'charter-ledger.json'), 'utf8')
  );
  const forkedLedger = CharterLedger.fromEntries(forkedLedgerData.entries);
  assert.equal(forkedLedger.isActiveMember(aliceJson.id), true);
  const carriedAlice = forkedLedger.getMember(aliceJson.id);
  assert.equal(carriedAlice.ed25519Pub, aliceJson.ed25519Pub);
  assert.equal(carriedAlice.x25519Pub, aliceJson.x25519Pub);
  assert.equal(forkedLedger.getMember(bobJson.id), null);
});
