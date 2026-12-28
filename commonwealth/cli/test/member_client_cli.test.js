'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { BootstrapNode, OperatorMeshNode } = require('../../packages/mesh');
const { CharterLedger } = require('../../packages/charter');
const {
  InMemoryWgBackend,
  WireGuardVpnGateway
} = require('../../bridges/wireguard/wireguard_vpn_gateway');
const { ResendMailBridge } = require('../../bridges/resend/resend_mail_bridge');
const { MemberClientSession } = require('../../client/session');
const { runCli } = require('../cw');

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

test('member client CLI end-to-end: status, peers, encrypted rooms, mail, git bundles, and persistence', async (t) => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-member-cli-'));
  const bootstrap = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  await bootstrap.start();

  t.after(async () => {
    await bootstrap.close().catch(() => {});
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const stewardsDir = path.join(workDir, 'stewards');
  const aliceDir = path.join(workDir, 'member-alice');
  const bobDir = path.join(workDir, 'member-bob');
  const alicePass = 'alice-forest-passphrase-1';
  const bobPass = 'bob-timber-passphrase-2';
  const bobPassFile = path.join(workDir, 'bob.pass');
  await fs.writeFile(bobPassFile, `${bobPass}\n`, { mode: 0o600 });

  // Bootstrap charter and onboard Alice & Bob
  const initRes = await execCli([
    'init-stewards',
    '--dir',
    stewardsDir,
    '--name',
    'The Pineroot Network',
    '--bootstrap',
    bootstrap.endpoint,
    '--json'
  ]);
  assert.equal(initRes.exitCode, 0, initRes.stderr);
  const initJson = JSON.parse(initRes.stdout);

  const invAlice = JSON.parse(
    (await execCli(['invite', '--dir', stewardsDir, '--hint', 'alice', '--json'])).stdout
  );
  const invBob = JSON.parse(
    (await execCli(['invite', '--dir', stewardsDir, '--hint', 'bob', '--json'])).stdout
  );

  const onAlice = await execCli([
    'onboard',
    '--dir',
    aliceDir,
    '--label',
    'alice',
    '--invite',
    invAlice.code,
    '--passphrase',
    alicePass,
    '--stewards-dir',
    stewardsDir,
    '--json'
  ]);
  assert.equal(onAlice.exitCode, 0, onAlice.stderr);
  const aliceInfo = JSON.parse(onAlice.stdout);

  const onBob = await execCli([
    'onboard',
    '--dir',
    bobDir,
    '--label',
    'bob',
    '--invite',
    invBob.code,
    '--passphrase',
    bobPass,
    '--stewards-dir',
    stewardsDir,
    '--json'
  ]);
  assert.equal(onBob.exitCode, 0, onBob.stderr);
  const bobInfo = JSON.parse(onBob.stdout);

  // Verify onboard initialized client-config.json (0600) and charter-cache.json
  const aliceCfgStat = await fs.stat(path.join(aliceDir, 'client-config.json'));
  assert.equal(aliceCfgStat.mode & 0o777, 0o600);
  const aliceCfg = JSON.parse(await fs.readFile(path.join(aliceDir, 'client-config.json'), 'utf8'));
  assert.deepEqual(aliceCfg.bootstrapEndpoints, [bootstrap.endpoint]);
  assert.equal(aliceCfg.charterPubHex, initJson.charterPub);

  // 1. cw status + cw peer add (using --passphrase and --passphrase-file)
  const aliceStatusRes = await execCli([
    'status',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--json'
  ]);
  assert.equal(aliceStatusRes.exitCode, 0, aliceStatusRes.stderr);
  const aliceStatus = JSON.parse(aliceStatusRes.stdout);
  assert.equal(aliceStatus.member.id, aliceInfo.id);
  assert.equal(aliceStatus.member.label, 'alice');
  assert.ok(/^[0-9a-f]{64}$/.test(aliceStatus.outboxFeeds.mailOutboxFeedKeyHex));
  assert.ok(/^[0-9a-f]{64}$/.test(aliceStatus.outboxFeeds.channelsOutboxFeedKeyHex));

  const bobStatusRes = await execCli([
    'status',
    '--dir',
    bobDir,
    '--passphrase-file',
    bobPassFile,
    '--json'
  ]);
  assert.equal(bobStatusRes.exitCode, 0, bobStatusRes.stderr);
  const bobStatus = JSON.parse(bobStatusRes.stdout);
  assert.equal(bobStatus.member.id, bobInfo.id);
  assert.ok(/^[0-9a-f]{64}$/.test(bobStatus.outboxFeeds.mailOutboxFeedKeyHex));

  const aliceAddBob = await execCli([
    'peer',
    'add',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--profile',
    bobInfo.publicProfilePath,
    '--mail-feed',
    bobStatus.outboxFeeds.mailOutboxFeedKeyHex,
    '--room-key-feed',
    bobStatus.outboxFeeds.channelsOutboxFeedKeyHex,
    '--json'
  ]);
  assert.equal(aliceAddBob.exitCode, 0, aliceAddBob.stderr);
  const aliceAddBobJson = JSON.parse(aliceAddBob.stdout);
  assert.equal(aliceAddBobJson.peer.id, bobInfo.id);

  const bobAddAlice = await execCli([
    'peer',
    'add',
    '--dir',
    bobDir,
    '--passphrase-file',
    bobPassFile,
    '--member-id',
    aliceInfo.id,
    '--label',
    'alice',
    '--ed25519-pub',
    aliceInfo.ed25519Pub,
    '--x25519-pub',
    aliceInfo.x25519Pub,
    '--mail-feed',
    aliceStatus.outboxFeeds.mailOutboxFeedKeyHex,
    '--room-key-feed',
    aliceStatus.outboxFeeds.channelsOutboxFeedKeyHex,
    '--json'
  ]);
  assert.equal(bobAddAlice.exitCode, 0, bobAddAlice.stderr);

  const peerListRes = await execCli([
    'peer',
    'list',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--json'
  ]);
  assert.equal(peerListRes.exitCode, 0, peerListRes.stderr);
  const peerListJson = JSON.parse(peerListRes.stdout);
  assert.equal(peerListJson.members.length, 2);

  // 2. cw room create -> cw room post (separate CLI run) -> Bob syncs & reads -> Bob posts -> Alice reads
  const createRoomRes = await execCli([
    'room',
    'create',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--slug',
    'founders-cabin',
    '--title',
    'Founders Cabin',
    '--members',
    'bob',
    '--json'
  ]);
  assert.equal(createRoomRes.exitCode, 0, createRoomRes.stderr);
  const createRoomJson = JSON.parse(createRoomRes.stdout);
  assert.equal(createRoomJson.visibility, 'private');
  assert.deepEqual(createRoomJson.distributedTo, [bobInfo.id]);

  // Separate invocation: Alice posts to the private room using persisted channel key
  const alicePostRes = await execCli([
    'room',
    'post',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--slug',
    'founders-cabin',
    '--text',
    'Pine roots run deep.',
    '--json'
  ]);
  assert.equal(alicePostRes.exitCode, 0, alicePostRes.stderr);
  const alicePostJson = JSON.parse(alicePostRes.stdout);
  assert.equal(alicePostJson.visibility, 'private');
  const aliceRoomFeedKey = alicePostJson.feedKeyHex;

  // 3. Alice sends internal [INTERNAL-E2EE] mail and tests gateway consent enforcement
  const internalMailRes = await execCli([
    'mail',
    'send',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--to',
    'bob',
    '--subject',
    'Trailhead',
    '--body',
    'Meet at the cedar ridge at dawn.',
    '--json'
  ]);
  assert.equal(internalMailRes.exitCode, 0, internalMailRes.stderr);
  const internalMailJson = JSON.parse(internalMailRes.stdout);
  assert.equal(internalMailJson.confidentialityIndicator, '[INTERNAL-E2EE]');
  assert.equal(internalMailJson.toMemberId, bobInfo.id);

  // Silent downgrade / missing consent for external recipient must fail
  const unconsentedExternalRes = await execCli([
    'mail',
    'send',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--to',
    'outside@example.org',
    '--subject',
    'External Notice',
    '--body',
    'Plaintext bridge test',
    '--json'
  ]);
  assert.notEqual(unconsentedExternalRes.exitCode, 0);
  const unconsentedErr = JSON.parse(unconsentedExternalRes.stderr);
  assert.ok(unconsentedErr.error.code.startsWith('EXTERNAL_GATEWAY_CONSENT_REQUIRED'));

  // Explicit --acknowledge-gateway succeeds
  const consentedExternalRes = await execCli([
    'mail',
    'send',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--to',
    'outside@example.org',
    '--subject',
    'External Notice',
    '--body',
    'Plaintext bridge test',
    '--acknowledge-gateway',
    '--json'
  ]);
  assert.equal(consentedExternalRes.exitCode, 0, consentedExternalRes.stderr);
  const consentedExternalJson = JSON.parse(consentedExternalRes.stdout);
  assert.equal(consentedExternalJson.confidentialityIndicator, '[EXTERNAL-UNENCRYPTED-GATEWAY]');
  assert.equal(consentedExternalJson.deliveryStatus, 'queued');

  const aliceSentRes = await execCli([
    'mail',
    'sent',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--json'
  ]);
  assert.equal(aliceSentRes.exitCode, 0, aliceSentRes.stderr);
  const aliceSentJson = JSON.parse(aliceSentRes.stdout);
  assert.equal(aliceSentJson.messages.length, 2);

  // 4. Alice publishes a real temp git repository bundle
  const sampleRepoDir = path.join(workDir, 'sample-repo');
  await fs.mkdir(sampleRepoDir, { recursive: true });
  execFileSync('git', ['init', sampleRepoDir], { stdio: 'ignore' });
  execFileSync('git', ['-C', sampleRepoDir, 'config', 'user.name', 'Alice'], { stdio: 'ignore' });
  execFileSync('git', ['-C', sampleRepoDir, 'config', 'user.email', 'alice@pineroot.net'], { stdio: 'ignore' });
  await fs.writeFile(path.join(sampleRepoDir, 'README.md'), '# Pineroot Notes\n', 'utf8');
  execFileSync('git', ['-C', sampleRepoDir, 'add', 'README.md'], { stdio: 'ignore' });
  execFileSync('git', ['-C', sampleRepoDir, 'commit', '-m', 'Initial pineroot commit'], { stdio: 'ignore' });
  const expectedGitLog = execFileSync('git', ['-C', sampleRepoDir, 'log', '-1', '--format=%H %s'], {
    encoding: 'utf8'
  }).trim();

  const gitPubRes = await execCli([
    'git',
    'publish',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--repo',
    sampleRepoDir,
    '--slug',
    'pine-notes',
    '--description',
    'Commonwealth notes repo',
    '--json'
  ]);
  assert.equal(gitPubRes.exitCode, 0, gitPubRes.stderr);
  const gitPubJson = JSON.parse(gitPubRes.stdout);
  assert.equal(gitPubJson.repoSlug, 'pine-notes');
  const aliceGitFeedKey = gitPubJson.feedKeyHex;

  // Re-open Alice's session (verifying Step 6 re-announces persisted comm- & pub- feeds on Hyperswarm)
  // while Bob executes CLI sync/read/mail/clone in separate CLI invocations!
  let aliceOnline = await MemberClientSession.open({
    memberDir: aliceDir,
    passphrase: alicePass
  });
  try {
    // Bob syncs room key
    const bobRoomSync = await execCli([
      'room',
      'sync',
      '--dir',
      bobDir,
      '--passphrase-file',
      bobPassFile,
      '--min-blocks',
      '2',
      '--json'
    ]);
    assert.equal(bobRoomSync.exitCode, 0, bobRoomSync.stderr);
    const bobRoomSyncJson = JSON.parse(bobRoomSync.stdout);
    assert.equal(bobRoomSyncJson.syncedCount, 1);
    assert.equal(bobRoomSyncJson.synced[0].slug, 'founders-cabin');

    // Bob reads Alice's encrypted room message
    const bobReadRes = await execCli([
      'room',
      'read',
      '--dir',
      bobDir,
      '--passphrase-file',
      bobPassFile,
      '--slug',
      'founders-cabin',
      '--writer',
      aliceRoomFeedKey,
      '--json'
    ]);
    assert.equal(bobReadRes.exitCode, 0, bobReadRes.stderr);
    const bobReadJson = JSON.parse(bobReadRes.stdout);
    assert.equal(bobReadJson.messages.length, 1);
    assert.equal(bobReadJson.messages[0].text, 'Pine roots run deep.');
    assert.equal(bobReadJson.messages[0].authorLabel, 'alice');

    // Bob syncs mail and reads Alice's [INTERNAL-E2EE] mail
    const bobMailSync = await execCli([
      'mail',
      'sync',
      '--dir',
      bobDir,
      '--passphrase-file',
      bobPassFile,
      '--min-blocks',
      '2',
      '--json'
    ]);
    assert.equal(bobMailSync.exitCode, 0, bobMailSync.stderr);

    const bobInboxRes = await execCli([
      'mail',
      'inbox',
      '--dir',
      bobDir,
      '--passphrase-file',
      bobPassFile,
      '--json'
    ]);
    assert.equal(bobInboxRes.exitCode, 0, bobInboxRes.stderr);
    const bobInboxJson = JSON.parse(bobInboxRes.stdout);
    assert.equal(bobInboxJson.messages.length, 1);
    assert.equal(bobInboxJson.messages[0].confidentialityIndicator, '[INTERNAL-E2EE]');
    assert.equal(bobInboxJson.messages[0].subject, 'Trailhead');
    assert.equal(bobInboxJson.messages[0].body, 'Meet at the cedar ridge at dawn.');
    assert.equal(bobInboxJson.messages[0].senderLabel, 'alice');

    // Bob clones Alice's git bundle feed over P2P Hypercore
    const bobClonedRepoDir = path.join(workDir, 'bob-cloned-pine-notes');
    const gitCloneRes = await execCli([
      'git',
      'clone',
      '--dir',
      bobDir,
      '--passphrase-file',
      bobPassFile,
      '--feed',
      aliceGitFeedKey,
      '--target',
      bobClonedRepoDir,
      '--min-blocks',
      '1',
      '--json'
    ]);
    assert.equal(gitCloneRes.exitCode, 0, gitCloneRes.stderr);
    const gitCloneJson = JSON.parse(gitCloneRes.stdout);
    assert.equal(gitCloneJson.repoSlug, 'pine-notes');

    const clonedGitLog = execFileSync('git', ['-C', bobClonedRepoDir, 'log', '-1', '--format=%H %s'], {
      encoding: 'utf8'
    }).trim();
    assert.equal(clonedGitLog, expectedGitLog);

    const bobGitListRes = await execCli([
      'git',
      'list',
      '--dir',
      bobDir,
      '--passphrase-file',
      bobPassFile,
      '--json'
    ]);
    assert.equal(bobGitListRes.exitCode, 0, bobGitListRes.stderr);
    const bobGitListJson = JSON.parse(bobGitListRes.stdout);
    assert.equal(bobGitListJson.repos.length, 1);
    assert.equal(bobGitListJson.repos[0].repoSlug, 'pine-notes');
  } finally {
    await aliceOnline.close();
    aliceOnline = null;
  }

  // Bob posts a reply in a fresh CLI run, then comes online so Alice's fresh CLI run reads both messages!
  const bobPostRes = await execCli([
    'room',
    'post',
    '--dir',
    bobDir,
    '--passphrase-file',
    bobPassFile,
    '--slug',
    'founders-cabin',
    '--text',
    'Water is clear at the ridge.',
    '--json'
  ]);
  assert.equal(bobPostRes.exitCode, 0, bobPostRes.stderr);
  const bobRoomFeedKey = JSON.parse(bobPostRes.stdout).feedKeyHex;

  // Verify Bob's room list & cached read across restarts
  const bobRoomsRes = await execCli([
    'room',
    'list',
    '--dir',
    bobDir,
    '--passphrase-file',
    bobPassFile,
    '--json'
  ]);
  assert.equal(bobRoomsRes.exitCode, 0, bobRoomsRes.stderr);
  const bobRoomsJson = JSON.parse(bobRoomsRes.stdout);
  assert.equal(bobRoomsJson.rooms.length, 1);
  assert.deepEqual(bobRoomsJson.rooms[0].watchedWriterFeedKeys, [aliceRoomFeedKey]);

  let bobOnline = await MemberClientSession.open({
    memberDir: bobDir,
    passphrase: bobPass
  });
  try {
    const aliceReadBothRes = await execCli([
      'room',
      'read',
      '--dir',
      aliceDir,
      '--passphrase',
      alicePass,
      '--slug',
      'founders-cabin',
      '--writer',
      bobRoomFeedKey,
      '--json'
    ]);
    assert.equal(aliceReadBothRes.exitCode, 0, aliceReadBothRes.stderr);
    const aliceReadBothJson = JSON.parse(aliceReadBothRes.stdout);
    assert.equal(aliceReadBothJson.messages.length, 2);
    assert.deepEqual(
      aliceReadBothJson.messages.map((m) => `${m.authorLabel}: ${m.text}`),
      [
        'alice: Pine roots run deep.',
        'bob: Water is clear at the ridge.'
      ]
    );
  } finally {
    await bobOnline.close();
    bobOnline = null;
  }
});

test('cw app launches loopback server and exits cleanly on SIGTERM', async (t) => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-app-cli-'));
  t.after(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const stewardsDir = path.join(workDir, 'stewards');
  const memberDir = path.join(workDir, 'member-alice');
  const pass = 'app-launch-passphrase-99';

  await execCli(['init-stewards', '--dir', stewardsDir, '--json']);
  const inv = JSON.parse((await execCli(['invite', '--dir', stewardsDir, '--json'])).stdout);
  const onboarded = await execCli([
    'onboard',
    '--dir',
    memberDir,
    '--label',
    'alice',
    '--invite',
    inv.code,
    '--passphrase',
    pass,
    '--stewards-dir',
    stewardsDir,
    '--json'
  ]);
  assert.equal(onboarded.exitCode, 0, onboarded.stderr);

  const cwBin = path.join(__dirname, '..', 'cw.js');
  const child = spawn(
    process.execPath,
    [cwBin, 'app', '--dir', memberDir, '--passphrase', pass, '--port', '0', '--json'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });

  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for cw app ready. stdout=${stdout} stderr=${stderr}`));
    }, 15000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      try {
        const parsed = JSON.parse(stdout);
        if (parsed && parsed.event === 'app_ready') {
          clearTimeout(timer);
          resolve(parsed);
        }
      } catch {
        // Wait for complete JSON payload
      }
    });

    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`cw app exited prematurely with code ${code}: ${stderr}`));
    });
  });

  assert.equal(ready.ok, true);
  assert.equal(ready.host, '127.0.0.1');
  assert.ok(ready.port > 0);
  assert.ok(ready.launchUrl.includes('/launch?token='));

  // Verify the loopback app responds over HTTP
  const resp = await fetch(ready.launchUrl, { redirect: 'manual' });
  assert.equal(resp.status, 302);

  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  child.kill('SIGTERM');
  const exitResult = await exitPromise;
  assert.equal(exitResult.code, 0, `Expected clean exit 0, got code=${exitResult.code} signal=${exitResult.signal}`);
});

test('cw vpn lifecycle (HTTP + DHT + feed sync + QR) and cw mail outbound relay end-to-end', async (t) => {
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-vpn-mail-relay-'));
  const bootstrap = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  await bootstrap.start();

  let gwMesh = null;
  let gateway = null;
  let gwHttp = null;
  let mailMesh = null;
  let mailServer = null;

  t.after(async () => {
    if (gwHttp) await gwHttp.close().catch(() => {});
    if (gateway) await gateway.close().catch(() => {});
    if (gwMesh) await gwMesh.close().catch(() => {});
    if (mailServer) await mailServer.close().catch(() => {});
    if (mailMesh) await mailMesh.close().catch(() => {});
    await bootstrap.close().catch(() => {});
    await fs.rm(workDir, { recursive: true, force: true });
  });

  const stewardsDir = path.join(workDir, 'stewards');
  const aliceDir = path.join(workDir, 'member-alice');
  const alicePass = 'alice-vpn-relay-passphrase-1';

  await execCli([
    'init-stewards',
    '--dir',
    stewardsDir,
    '--name',
    'The Pineroot Network',
    '--bootstrap',
    bootstrap.endpoint,
    '--json'
  ]);
  const inv = JSON.parse(
    (await execCli(['invite', '--dir', stewardsDir, '--hint', 'alice', '--json'])).stdout
  );
  const onboarded = await execCli([
    'onboard',
    '--dir',
    aliceDir,
    '--label',
    'alice',
    '--invite',
    inv.code,
    '--passphrase',
    alicePass,
    '--stewards-dir',
    stewardsDir,
    '--json'
  ]);
  assert.equal(onboarded.exitCode, 0, onboarded.stderr);

  const ledgerData = JSON.parse(
    await fs.readFile(path.join(stewardsDir, 'charter-ledger.json'), 'utf8')
  );
  const ledger = CharterLedger.fromEntries(ledgerData.entries);

  // Start real in-process WireGuardVpnGateway (Hypercore feed + HyperDHT + HTTP control)
  gwMesh = new OperatorMeshNode({
    nodeId: 'test-vpn-gw',
    storageDir: path.join(workDir, 'gw-mesh'),
    bootstrap: [bootstrap.endpoint]
  });
  await gwMesh.start();

  const wgBackend = new InMemoryWgBackend();
  gateway = new WireGuardVpnGateway({
    meshNode: gwMesh,
    charterLedger: ledger,
    gatewayId: 'gw-test-1',
    name: 'exit-us',
    region: 'us-east',
    wgEndpoint: '198.51.100.10:51820',
    subnetCidr: '10.66.0.0/24',
    ipv6SubnetCidr: 'fd70:696e:6572:66::/64',
    maxDevicesPerMember: 3,
    statePath: path.join(workDir, 'gw-peers.json'),
    wgBackend
  });
  const gwInfo = await gateway.start();
  gwHttp = await gateway.startHttpServer({ host: '127.0.0.1', port: 0 });

  // 1. Register gateway via HTTP control URL and enroll device with --qr and --out
  const gwAddRes = await execCli([
    'vpn',
    'gateway-add',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--name',
    'exit-us',
    '--gateway-pub',
    gwInfo.gatewayEd25519Pub,
    '--control-url',
    gwHttp.url,
    '--region',
    'us-east',
    '--json'
  ]);
  assert.equal(gwAddRes.exitCode, 0, gwAddRes.stderr);

  const exportedConfPath = path.join(workDir, 'exported-phone.conf');
  const enrollHttpRes = await execCli([
    'vpn',
    'enroll',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--gateway',
    'exit-us',
    '--device',
    'phone',
    '--ttl-days',
    '30',
    '--out',
    exportedConfPath,
    '--qr'
  ]);
  assert.equal(enrollHttpRes.exitCode, 0, enrollHttpRes.stderr);
  assert.match(enrollHttpRes.stdout, /Enrolled VPN device "phone" on gateway "exit-us"/);
  assert.match(enrollHttpRes.stdout, /[█▀▄]/);

  const storedConfPath = path.join(aliceDir, 'vpn', 'exit-us-phone.conf');
  const storedStat = await fs.stat(storedConfPath);
  assert.equal(storedStat.mode & 0o777, 0o600);
  const exportedStat = await fs.stat(exportedConfPath);
  assert.equal(exportedStat.mode & 0o777, 0o600);

  const confText = await fs.readFile(storedConfPath, 'utf8');
  assert.match(confText, /\[Interface\]/);
  assert.match(confText, /PrivateKey = [A-Za-z0-9+/]{43}=/);
  assert.match(confText, /Endpoint = 198\.51\.100\.10:51820/);
  assert.match(confText, /DNS = 10\.66\.0\.1/);

  // Verify client-config.json NEVER persists WireGuard private keys
  const cfgRaw = await fs.readFile(path.join(aliceDir, 'client-config.json'), 'utf8');
  assert.equal(cfgRaw.includes('PrivateKey'), false);
  assert.equal(cfgRaw.includes('wgPrivateKeyBase64'), false);
  const cfgJson = JSON.parse(cfgRaw);
  assert.equal(cfgJson.vpnDevices.length, 1);
  assert.equal(cfgJson.vpnDevices[0].deviceId, 'phone');

  // 2. List remote + local devices and inspect config --qr
  const listRemoteRes = await execCli([
    'vpn',
    'list',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--gateway',
    'exit-us',
    '--remote',
    '--json'
  ]);
  assert.equal(listRemoteRes.exitCode, 0, listRemoteRes.stderr);
  const listRemoteJson = JSON.parse(listRemoteRes.stdout);
  assert.equal(listRemoteJson.devices.length, 1);
  assert.equal(listRemoteJson.devices[0].inRemote, true);
  assert.equal(listRemoteJson.devices[0].inLocal, true);

  const cfgCmdRes = await execCli([
    'vpn',
    'config',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--gateway',
    'exit-us',
    '--device',
    'phone',
    '--qr',
    '--json'
  ]);
  assert.equal(cfgCmdRes.exitCode, 0, cfgCmdRes.stderr);
  const cfgCmdJson = JSON.parse(cfgCmdRes.stdout);
  assert.equal(cfgCmdJson.configText, confText);
  assert.ok(Array.isArray(cfgCmdJson.qr.modules));
  assert.match(cfgCmdJson.qrTerminal, /[█▀▄]/);

  // 3. Revoke phone and verify local .conf is deleted and backend peer removed
  const revokeRes = await execCli([
    'vpn',
    'revoke',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--gateway',
    'exit-us',
    '--device',
    'phone',
    '--json'
  ]);
  assert.equal(revokeRes.exitCode, 0, revokeRes.stderr);
  assert.equal(JSON.parse(revokeRes.stdout).revoked, true);
  await assert.rejects(() => fs.stat(storedConfPath), { code: 'ENOENT' });
  assert.equal((await wgBackend.listPeers()).size, 0);

  // 4. Sync gateway via Hypercore feed and enroll laptop over HyperDHT (without controlUrl)
  await execCli([
    'vpn',
    'gateway-add',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--name',
    'exit-us',
    '--gateway-pub',
    gwInfo.gatewayEd25519Pub,
    '--feed',
    gwInfo.gatewayFeedKeyHex,
    '--json'
  ]);
  const syncGwRes = await execCli([
    'vpn',
    'gateways',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--sync',
    '--json'
  ]);
  assert.equal(syncGwRes.exitCode, 0, syncGwRes.stderr);
  const syncGwJson = JSON.parse(syncGwRes.stdout);
  assert.equal(syncGwJson.syncedCount, 1);
  assert.equal(syncGwJson.gateways[0].wgEndpoint, '198.51.100.10:51820');

  const enrollDhtRes = await execCli([
    'vpn',
    'enroll',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--gateway',
    'exit-us',
    '--device',
    'laptop',
    '--json'
  ]);
  assert.equal(enrollDhtRes.exitCode, 0, enrollDhtRes.stderr);
  const enrollDhtJson = JSON.parse(enrollDhtRes.stdout);
  assert.equal(enrollDhtJson.device.deviceId, 'laptop');
  assert.equal((await wgBackend.listPeers()).size, 1);

  // 5. Test cw mail send --mail-relay-url against a real in-process ResendMailBridge outbound relay
  mailMesh = new OperatorMeshNode({
    nodeId: 'test-mail-bridge',
    storageDir: path.join(workDir, 'mail-mesh'),
    bootstrap: [bootstrap.endpoint]
  });
  await mailMesh.start();

  const resendCalls = [];
  const mockFetch = async (url, opts) => {
    resendCalls.push({ url, opts, body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ id: `re_mock_${resendCalls.length}` }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const mailBridge = new ResendMailBridge({
    meshNode: mailMesh,
    charterLedger: ledger,
    domain: 'pineroot.net',
    sendApiKey: 're_test_send_key',
    fetchImpl: mockFetch,
    enableOutboundRelay: true
  });
  await mailBridge.start();
  mailServer = await mailBridge.startWebhookServer({ host: '127.0.0.1', port: 0 });

  const relaySend1 = await execCli([
    'mail',
    'send',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--to',
    'partner@example.org',
    '--subject',
    'Relay Hello',
    '--body',
    'Sent over authenticated relay.',
    '--acknowledge-gateway',
    '--mail-relay-url',
    mailServer.outboundUrl,
    '--json'
  ]);
  assert.equal(relaySend1.exitCode, 0, relaySend1.stderr);
  const relayJson1 = JSON.parse(relaySend1.stdout);
  assert.equal(relayJson1.deliveryStatus, 'sent');
  assert.equal(relayJson1.providerId, 're_mock_1');
  assert.equal(resendCalls.length, 1);
  assert.equal(resendCalls[0].body.from, 'alice <alice@pineroot.net>');
  assert.deepEqual(resendCalls[0].body.to, ['partner@example.org']);

  // Second send without --mail-relay-url uses persisted config.mailRelayUrl
  const relaySend2 = await execCli([
    'mail',
    'send',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--to',
    'partner2@example.org',
    '--subject',
    'Relay Persisted',
    '--body',
    'Using persisted relay URL.',
    '--acknowledge-gateway',
    '--json'
  ]);
  assert.equal(relaySend2.exitCode, 0, relaySend2.stderr);
  const relayJson2 = JSON.parse(relaySend2.stdout);
  assert.equal(relayJson2.deliveryStatus, 'sent');
  assert.equal(relayJson2.providerId, 're_mock_2');

  // Verify cw status reflects mailRelayUrl, vpnGateways, and vpnDevices
  const statusRes = await execCli([
    'status',
    '--dir',
    aliceDir,
    '--passphrase',
    alicePass,
    '--json'
  ]);
  assert.equal(statusRes.exitCode, 0, statusRes.stderr);
  const statusJson = JSON.parse(statusRes.stdout);
  assert.equal(statusJson.mailRelayUrl, mailServer.outboundUrl);
  assert.equal(statusJson.vpnGateways, 1);
  assert.equal(statusJson.vpnDevices, 2);
});
