'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtemp, readFile, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

const {
  createMemberIdentity,
  createSignedCharterOp,
  generateEd25519Keypair
} = require('../packages/charter');
const { BootstrapNode, OperatorMeshNode } = require('../packages/mesh');
const { CommonwealthRuntime } = require('../packages/sdk');
const { renderQrTerminal } = require('../bridges/wireguard/qr');
const {
  VPN_EXIT_SCOPE,
  createSignedVpnEnrollRequest,
  createSignedVpnListRequest,
  createSignedVpnRevokeRequest,
  renderWireGuardClientConfig,
  sendVpnControlRequestOverDht,
  sendVpnControlRequestOverHttp,
  verifyVpnGatewayAnnouncement
} = require('../bridges/wireguard/wireguard_vpn_gateway');
const { parseVpnGatewayConfig } = require('../cli/vpn_gateway_daemon');

const DAEMON_PATH = resolve(__dirname, '../cli/vpn_gateway_daemon.js');

function spawnVpnGateway(args, envOverrides = {}) {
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
      rejectReady(new Error(`Timed out waiting for vpn_gateway_ready. stderr: ${stderr}`));
    }, 20000);

    const onExit = (code, signal) => {
      clearTimeout(timer);
      rejectReady(
        new Error(`VPN gateway exited before ready (code=${code}, signal=${signal}). stderr: ${stderr}`)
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
          if (parsed && parsed.event === 'vpn_gateway_ready') {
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

test('vpn_gateway_daemon --help prints usage and exits 0', async () => {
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
  assert.match(res.stdout, /--wg-endpoint/);
  assert.match(res.stdout, /--mock-wg/);
});

test('parseVpnGatewayConfig parses CLI flags and CW_VPN_* env vars and rejects missing required args', () => {
  assert.throws(() => parseVpnGatewayConfig([], {}), /--bootstrap/);

  const feedKey = 'a'.repeat(64);
  const pubKey = 'b'.repeat(64);
  const parsed = parseVpnGatewayConfig([], {
    CW_VPN_DATA_DIR: '/tmp/vpn-test',
    CW_VPN_GATEWAY_ID: 'gw-test',
    CW_VPN_NAME: 'north-exit',
    CW_VPN_REGION: 'ca-central',
    CW_BOOTSTRAP: '127.0.0.1:49737',
    CW_CHARTER_FEED_KEY: feedKey,
    CW_CHARTER_PUB_HEX: pubKey,
    CW_VPN_WG_INTERFACE: 'wg1',
    CW_VPN_WG_ENDPOINT: '198.51.100.20:51820',
    CW_VPN_SUBNET_CIDR: '10.77.0.0/24',
    CW_VPN_IPV6_SUBNET_CIDR: 'fd70:696e:6572:77::/64',
    CW_VPN_DNS: '10.77.0.1, 10.77.0.2',
    CW_VPN_MAX_DEVICES: '3',
    CW_VPN_RECONCILE_INTERVAL_MS: '5000',
    CW_VPN_CONTROL_BIND_HOST: '127.0.0.1',
    CW_VPN_CONTROL_PORT: '0',
    CW_VPN_MOCK_WG: '1'
  });

  assert.equal(parsed.help, false);
  assert.equal(parsed.gatewayId, 'gw-test');
  assert.equal(parsed.name, 'north-exit');
  assert.equal(parsed.region, 'ca-central');
  assert.deepEqual(parsed.bootstrap, ['127.0.0.1:49737']);
  assert.equal(parsed.charterFeedKeyHex, feedKey);
  assert.equal(parsed.charterPubHex, pubKey);
  assert.equal(parsed.wgInterface, 'wg1');
  assert.equal(parsed.wgEndpoint, '198.51.100.20:51820');
  assert.equal(parsed.subnetCidr, '10.77.0.0/24');
  assert.equal(parsed.ipv6SubnetCidr, 'fd70:696e:6572:77::/64');
  assert.deepEqual(parsed.dnsAddresses, ['10.77.0.1', '10.77.0.2']);
  assert.equal(parsed.maxDevicesPerMember, 3);
  assert.equal(parsed.reconcileIntervalMs, 5000);
  assert.equal(parsed.controlPort, 0);
  assert.equal(parsed.mockWg, true);
});

test('vpn_gateway_daemon syncs charter, enrolls/lists/revokes over DHT & HTTP and tracks live charter revocation', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'cw-vpn-gateway-daemon-'));
  const founderDir = join(workDir, 'founder');
  const daemonDataDir = join(workDir, 'daemon-data');
  const memberMeshDir = join(workDir, 'member-mesh');
  const bootstrap = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  await bootstrap.start();

  const alice = createMemberIdentity({ label: 'alice' });
  const bob = createMemberIdentity({ label: 'bob' });
  const steward = generateEd25519Keypair();

  let founderRuntime = null;
  let memberMesh = null;
  let daemon = null;

  t.after(async () => {
    if (daemon) await daemon.stop().catch(() => {});
    if (memberMesh) await memberMesh.close().catch(() => {});
    if (founderRuntime) await founderRuntime.close().catch(() => {});
    await bootstrap.close().catch(() => {});
    await rm(workDir, { recursive: true, force: true });
  });

  // 1. Set up founder charter Hypercore feed admitting alice and bob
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
        memberId: alice.id,
        label: alice.label,
        ed25519Pub: alice.ed25519Pub,
        x25519Pub: alice.x25519Pub,
        scopes: [VPN_EXIT_SCOPE]
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );

  await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 2,
      timestamp: 1002,
      type: 'ADMIT_MEMBER',
      payload: {
        memberId: bob.id,
        label: bob.label,
        ed25519Pub: bob.ed25519Pub,
        x25519Pub: bob.x25519Pub,
        scopes: [VPN_EXIT_SCOPE]
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );

  // 2. Spawn vpn_gateway_daemon.js with --mock-wg
  daemon = spawnVpnGateway([
    '--data-dir',
    daemonDataDir,
    '--gateway-id',
    'gw-demo',
    '--name',
    'pineroot-exit-1',
    '--region',
    'us-west',
    '--bootstrap',
    bootstrap.endpoint,
    '--charter-feed',
    genesis.charterFeedKeyHex,
    '--charter-pub',
    founderRuntime.charterLedger.snapshot().charterPub,
    '--wg-endpoint',
    '198.51.100.50:51820',
    '--subnet-cidr',
    '10.66.0.0/24',
    '--ipv6-subnet-cidr',
    'fd70:696e:6572:66::/64',
    '--reconcile-interval-ms',
    '400',
    '--control-bind-host',
    '127.0.0.1',
    '--control-port',
    '0',
    '--mock-wg'
  ]);

  const ready = await daemon.readyPromise;
  assert.equal(ready.event, 'vpn_gateway_ready');
  assert.equal(ready.gatewayId, 'gw-demo');
  assert.equal(ready.name, 'pineroot-exit-1');
  assert.equal(ready.region, 'us-west');
  assert.equal(ready.activeCharterMembers, 2);
  assert.equal(ready.wgEndpoint, '198.51.100.50:51820');
  assert.match(ready.gatewayEd25519Pub, /^[0-9a-f]{64}$/);
  assert.match(ready.gatewayFeedKeyHex, /^[0-9a-f]{64}$/);
  assert.match(ready.controlUrl, /^http:\/\/127\.0\.0\.1:\d+$/);

  const idStat = await stat(join(daemonDataDir, 'gateway-identity.json'));
  assert.equal(idStat.mode & 0o777, 0o600);
  const cacheStat = await stat(join(daemonDataDir, 'charter-cache.json'));
  assert.equal(cacheStat.mode & 0o777, 0o600);
  const infoStat = await stat(join(daemonDataDir, 'gateway-info.json'));
  assert.equal(infoStat.mode & 0o777, 0o644);
  const infoFile = JSON.parse(await readFile(join(daemonDataDir, 'gateway-info.json'), 'utf8'));
  assert.equal(infoFile.gatewayEd25519Pub, ready.gatewayEd25519Pub);
  assert.equal(infoFile.controlUrl, ready.controlUrl);

  // 3. Read and verify gateway announcement from Hypercore feed
  memberMesh = new OperatorMeshNode({
    nodeId: 'member-client',
    storageDir: memberMeshDir,
    bootstrap: [bootstrap.endpoint]
  });
  await memberMesh.start();
  const annReplica = await memberMesh.openRemoteReplica(ready.gatewayFeedKeyHex, 'gw-ann', {
    valueEncoding: 'json'
  });
  for (let i = 0; i < 30 && annReplica.length < 1; i += 1) {
    await annReplica.update({ wait: false }).catch(() => {});
    if (annReplica.length < 1) await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(annReplica.length, 1);
  const announcement = await annReplica.get(0);
  assert.equal(verifyVpnGatewayAnnouncement(announcement), true);
  assert.equal(announcement.gatewayWgPubBase64, ready.gatewayWgPubBase64);

  // 4. Alice enrolls over HyperDHT, renders WireGuard config & QR terminal
  const aliceEnroll = createSignedVpnEnrollRequest({
    identity: alice,
    gatewayEd25519Pub: ready.gatewayEd25519Pub,
    deviceId: 'thinkpad'
  });
  const aliceRes = await sendVpnControlRequestOverDht({
    bootstrap: [bootstrap.endpoint],
    gatewayEd25519Pub: ready.gatewayEd25519Pub,
    request: aliceEnroll.request
  });
  assert.equal(aliceRes.ok, true);
  assert.equal(aliceRes.peer.assignedIpv4, '10.66.0.2');
  assert.equal(aliceRes.peer.assignedIpv6, 'fd70:696e:6572:66::2');

  const ini = renderWireGuardClientConfig({
    privateKeyBase64: aliceEnroll.device.wgPrivateKeyBase64,
    addressCidr: aliceRes.peer.addressCidr,
    ipv6AddressCidr: aliceRes.peer.ipv6AddressCidr,
    dns: aliceRes.gateway.dnsAddresses,
    gatewayPublicKeyBase64: aliceRes.gateway.gatewayWgPubBase64,
    endpoint: aliceRes.gateway.wgEndpoint
  });
  const qrText = renderQrTerminal(ini);
  assert.ok(qrText.split('\n').length > 10);

  // 5. Bob enrolls over HTTP, lists, then Alice revokes device
  const bobEnroll = createSignedVpnEnrollRequest({
    identity: bob,
    gatewayEd25519Pub: ready.gatewayEd25519Pub,
    deviceId: 'bob-phone'
  });
  const bobRes = await sendVpnControlRequestOverHttp({
    controlUrl: ready.controlUrl,
    action: 'enroll',
    request: bobEnroll.request
  });
  assert.equal(bobRes.ok, true);
  assert.equal(bobRes.peer.assignedIpv4, '10.66.0.3');

  const aliceList = await sendVpnControlRequestOverHttp({
    controlUrl: ready.controlUrl,
    action: 'list',
    request: createSignedVpnListRequest({
      identity: alice,
      gatewayEd25519Pub: ready.gatewayEd25519Pub
    })
  });
  assert.equal(aliceList.devices.length, 1);
  assert.equal(aliceList.devices[0].deviceId, 'thinkpad');

  const aliceRevoke = await sendVpnControlRequestOverDht({
    bootstrap: [bootstrap.endpoint],
    gatewayEd25519Pub: ready.gatewayEd25519Pub,
    request: createSignedVpnRevokeRequest({
      identity: alice,
      gatewayEd25519Pub: ready.gatewayEd25519Pub,
      deviceId: 'thinkpad'
    })
  });
  assert.equal(aliceRevoke.ok, true);
  assert.equal(aliceRevoke.revoked, true);

  // 6. Founder revokes Bob in charter; daemon syncs charter update and rejects Bob
  await founderRuntime.applyCharterOp(
    createSignedCharterOp({
      seq: 3,
      timestamp: Math.floor(Date.now() / 1000),
      type: 'REVOKE_MEMBERSHIP',
      payload: {
        memberId: bob.id,
        ruleCitation: '§4.2',
        evidenceDigest: 'sha256:bob-revoke',
        reasonSummary: 'Key compromise reported',
        appealWindowSeconds: 86400
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );

  let bobRejected = false;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const res = await sendVpnControlRequestOverDht({
      bootstrap: [bootstrap.endpoint],
      gatewayEd25519Pub: ready.gatewayEd25519Pub,
      request: createSignedVpnListRequest({
        identity: bob,
        gatewayEd25519Pub: ready.gatewayEd25519Pub
      })
    });
    if (res.ok === false && res.error === 'MEMBER_NOT_ACTIVE') {
      bobRejected = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.equal(bobRejected, true);

  const exitRes = await daemon.stop();
  daemon = null;
  assert.equal(exitRes.code, 0);
});
