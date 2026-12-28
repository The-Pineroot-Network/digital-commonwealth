'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { chmod, mkdtemp, readFile, rm, stat, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const {
  CharterLedger,
  createMemberIdentity,
  createSignedCharterOp,
  delegateDeviceSubkey,
  generateEd25519Keypair,
  generateX25519Keypair,
  revokeDeviceSubkey,
  signDomain,
  x25519KeypairFromPrivateKey
} = require('../../packages/charter');
const { BootstrapNode, OperatorMeshNode } = require('../../packages/mesh');
const { BridgePolicyError, BridgeVerificationError } = require('../errors');
const {
  encodeQrMatrix,
  renderQrTerminal,
  renderQrSvg
} = require('../wireguard/qr');
const {
  VPN_EXIT_SCOPE,
  VPN_ENROLL_DOMAIN,
  DEFAULT_VPN_SUBNET_CIDR,
  DEFAULT_VPN_MAX_DEVICES,
  hexX25519ToWireGuardBase64,
  wireGuardBase64ToHexX25519,
  deriveWireGuardPublicKeyBase64,
  renderWireGuardClientConfig,
  createSignedVpnEnrollRequest,
  createSignedVpnListRequest,
  createSignedVpnRevokeRequest,
  verifyVpnGatewayAnnouncement,
  sendVpnControlRequestOverDht,
  sendVpnControlRequestOverHttp,
  WgCliBackend,
  InMemoryWgBackend,
  WireGuardVpnGateway
} = require('../wireguard/wireguard_vpn_gateway');

function assertFinderPatternAt(modules, top, left) {
  for (let dr = 0; dr < 7; dr += 1) {
    for (let dc = 0; dc < 7; dc += 1) {
      const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
      const expected = dist === 2 ? 0 : 1;
      assert.equal(
        modules[top + dr][left + dc],
        expected,
        `Finder mismatch at (${top + dr}, ${left + dc})`
      );
    }
  }
}

test('qr.js encodes Versions 1..20 Byte mode Level L with valid structure and renderers', () => {
  // Version 1 (21x21)
  const v1 = encodeQrMatrix('pineroot.net');
  assert.equal(v1.version, 1);
  assert.equal(v1.size, 21);
  assert.equal(v1.modules.length, 21);
  for (const row of v1.modules) {
    assert.equal(row.length, 21);
    for (const cell of row) {
      assert.ok(cell === 0 || cell === 1);
    }
  }
  assertFinderPatternAt(v1.modules, 0, 0);
  assertFinderPatternAt(v1.modules, 0, 14);
  assertFinderPatternAt(v1.modules, 14, 0);
  // Dark module at (4*version + 9, 8)
  assert.equal(v1.modules[13][8], 1);
  // Timing pattern along row 6 and col 6
  for (let i = 8; i < v1.size - 8; i += 1) {
    assert.equal(v1.modules[6][i], i % 2 === 0 ? 1 : 0);
    assert.equal(v1.modules[i][6], i % 2 === 0 ? 1 : 0);
  }

  // Empty string & UTF-8 input
  const emptyQr = encodeQrMatrix('');
  assert.equal(emptyQr.version, 1);
  const utf8Qr = encodeQrMatrix('Libertas · Communitas · Scientia');
  assert.ok(utf8Qr.version >= 2);

  // Version 10+ (16-bit byte length header + version info + alignment patterns)
  const v10 = encodeQrMatrix('B'.repeat(250));
  assert.ok(v10.version >= 10 && v10.version <= 20);
  assert.equal(v10.size, 17 + 4 * v10.version);
  assertFinderPatternAt(v10.modules, 0, 0);
  assertFinderPatternAt(v10.modules, 0, v10.size - 7);
  assertFinderPatternAt(v10.modules, v10.size - 7, 0);
  assert.equal(v10.modules[4 * v10.version + 9][8], 1);

  // Version 20 capacity upper bound
  const v20 = encodeQrMatrix('X'.repeat(850));
  assert.equal(v20.version, 20);
  assert.equal(v20.size, 97);

  // Overflow throws RangeError
  assert.throws(() => encodeQrMatrix('Z'.repeat(900)), RangeError);

  // WireGuard client config (~300 bytes) terminal and SVG output
  const kpA = generateX25519Keypair();
  const kpG = generateX25519Keypair();
  const wgIni = renderWireGuardClientConfig({
    privateKeyBase64: hexX25519ToWireGuardBase64(kpA.privateKeyHex),
    addressCidr: '10.66.0.2/24',
    ipv6AddressCidr: 'fd70:696e:6572:66::2/64',
    dns: ['10.66.0.1'],
    gatewayPublicKeyBase64: hexX25519ToWireGuardBase64(kpG.publicKeyHex),
    endpoint: '203.0.113.10:51820'
  });

  const term = renderQrTerminal(wgIni, { quietZone: 2 });
  const termLines = term.split('\n');
  assert.ok(termLines.length >= 15);
  const firstLen = termLines[0].length;
  for (const line of termLines) {
    assert.equal(line.length, firstLen);
    assert.match(line, /^[█▀▄ ]+$/);
  }

  const svg = renderQrSvg(wgIni, { quietZone: 4, moduleSize: 4 });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /<rect width="\d+" height="\d+" fill="#ffffff"\/>/);
  assert.match(svg, /<path d="M[^"]+" fill="#000000"\/>/);
  assert.ok(svg.endsWith('</svg>'));
});

test('WireGuard key conversion, derivation, validation and INI rendering', () => {
  const kp = generateX25519Keypair();
  const b64Priv = hexX25519ToWireGuardBase64(kp.privateKeyHex);
  const b64Pub = hexX25519ToWireGuardBase64(kp.publicKeyHex);
  assert.equal(b64Priv.length, 44);
  assert.equal(b64Pub.length, 44);
  assert.equal(wireGuardBase64ToHexX25519(b64Priv), kp.privateKeyHex);
  assert.equal(wireGuardBase64ToHexX25519(b64Pub), kp.publicKeyHex);
  assert.equal(deriveWireGuardPublicKeyBase64(b64Priv), b64Pub);

  const fromHelper = x25519KeypairFromPrivateKey(kp.privateKeyHex);
  assert.equal(hexX25519ToWireGuardBase64(fromHelper.publicKeyHex), b64Pub);

  // Strict base64 validation rejects bad length and non-canonical padding bits
  assert.throws(() => wireGuardBase64ToHexX25519('short'), TypeError);
  assert.throws(() => hexX25519ToWireGuardBase64('abcd'), TypeError);
  const nonCanonical = `${b64Pub.slice(0, 42)}B=`;
  const roundTripCheck = Buffer.from(nonCanonical, 'base64').toString('base64');
  if (roundTripCheck !== nonCanonical) {
    assert.throws(() => wireGuardBase64ToHexX25519(nonCanonical), TypeError);
  }

  const ini = renderWireGuardClientConfig({
    privateKeyBase64: b64Priv,
    addressCidr: '10.66.0.2/24',
    dns: ['10.66.0.1'],
    gatewayPublicKeyBase64: b64Pub,
    endpoint: '198.51.100.7:51820'
  });
  assert.match(ini, /^\[Interface\]\nPrivateKey = /);
  assert.match(ini, /Address = 10\.66\.0\.2\/24\nDNS = 10\.66\.0\.1\n\n\[Peer\]\n/);
  assert.match(ini, /PersistentKeepalive = 25\n$/);

  // Reject CRLF INI injection
  assert.throws(
    () =>
      renderWireGuardClientConfig({
        privateKeyBase64: b64Priv,
        addressCidr: '10.66.0.2/24\nPostUp = evil',
        gatewayPublicKeyBase64: b64Pub,
        endpoint: '198.51.100.7:51820'
      }),
    BridgePolicyError
  );
});

test('WgCliBackend invokes explicit argv without shell and parses wg dump', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'cw-wg-cli-test-'));
  t.after(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  const gwKp = generateX25519Keypair();
  const gwPubB64 = hexX25519ToWireGuardBase64(gwKp.publicKeyHex);
  const peerKp = generateX25519Keypair();
  const peerPubB64 = hexX25519ToWireGuardBase64(peerKp.publicKeyHex);

  const logPath = join(workDir, 'wg-calls.log');
  const fakeWgPath = join(workDir, 'fake-wg');
  const script = `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(args) + '\\n');
if (args[0] === 'show' && args[2] === 'public-key') {
  process.stdout.write(${JSON.stringify(gwPubB64)} + '\\n');
} else if (args[0] === 'show' && args[2] === 'dump') {
  process.stdout.write(
    'priv\\t' + ${JSON.stringify(gwPubB64)} + '\\t51820\\toff\\n' +
    ${JSON.stringify(peerPubB64)} + '\\t(none)\\t(none)\\t10.66.0.2/32,fd70::2/128\\t0\\t0\\t0\\t25\\n'
  );
}
`;
  await writeFile(fakeWgPath, script, 'utf8');
  await chmod(fakeWgPath, 0o755);

  assert.throws(() => new WgCliBackend({ interfaceName: 'wg0;rm -rf' }), BridgePolicyError);

  const backend = new WgCliBackend({ interfaceName: 'wg0', wgBin: fakeWgPath });
  assert.equal(await backend.getPublicKey(), gwPubB64);

  const peers = await backend.listPeers();
  assert.equal(peers.size, 1);
  assert.deepEqual(peers.get(peerPubB64), ['10.66.0.2/32', 'fd70::2/128']);

  await backend.setPeer(peerPubB64, ['10.66.0.3/32']);
  await backend.removePeer(peerPubB64);

  const calls = (await readFile(logPath, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.deepEqual(calls[2], ['set', 'wg0', 'peer', peerPubB64, 'allowed-ips', '10.66.0.3/32']);
  assert.deepEqual(calls[3], ['set', 'wg0', 'peer', peerPubB64, 'remove']);
});

test('WireGuardVpnGateway full lifecycle over HyperDHT + HTTP, rotation, caps, expiry, charter revocation and restart', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'cw-vpn-gateway-test-'));
  const meshDir = join(workDir, 'mesh');
  const memberMeshDir = join(workDir, 'member-mesh');
  const statePath = join(workDir, 'peers.json');
  const bootstrap = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  let meshNode = null;
  let memberMesh = null;
  let gateway = null;

  t.after(async () => {
    if (gateway) await gateway.close().catch(() => {});
    if (memberMesh) await memberMesh.close().catch(() => {});
    if (meshNode) await meshNode.close().catch(() => {});
    await bootstrap.close().catch(() => {});
    await rm(workDir, { recursive: true, force: true });
  });

  await bootstrap.start();

  const steward = generateEd25519Keypair();
  const alice = createMemberIdentity({ label: 'alice' });
  const bob = createMemberIdentity({ label: 'bob' });
  const outsider = createMemberIdentity({ label: 'outsider' });

  let currentNow = 1700000000;
  let seq = 0;
  const ledger = new CharterLedger();
  ledger.applyEntry(
    createSignedCharterOp({
      seq: seq++,
      timestamp: currentNow,
      type: 'GENESIS',
      payload: {
        commonwealthName: 'The Pineroot Network',
        threshold: 1,
        stewards: { s1: steward.publicKeyHex }
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );
  ledger.applyEntry(
    createSignedCharterOp({
      seq: seq++,
      timestamp: currentNow,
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
  ledger.applyEntry(
    createSignedCharterOp({
      seq: seq++,
      timestamp: currentNow,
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

  const gatewayIdentity = generateEd25519Keypair();
  const gatewayIdObj = {
    id: 'gw-exit-1',
    ed25519SeedHex: gatewayIdentity.seedHex,
    ed25519Pub: gatewayIdentity.publicKeyHex
  };

  meshNode = new OperatorMeshNode({
    nodeId: 'vpn-gw-node',
    storageDir: meshDir,
    bootstrap: [bootstrap.endpoint]
  });
  await meshNode.start();

  memberMesh = new OperatorMeshNode({
    nodeId: 'member-reader',
    storageDir: memberMeshDir,
    bootstrap: [bootstrap.endpoint]
  });
  await memberMesh.start();

  const wgBackend = new InMemoryWgBackend();
  gateway = new WireGuardVpnGateway({
    meshNode,
    charterLedger: ledger,
    gatewayIdentity: gatewayIdObj,
    gatewayId: 'gw-exit-1',
    name: 'pineroot-exit',
    region: 'us-east',
    wgEndpoint: '198.51.100.10:51820',
    subnetCidr: DEFAULT_VPN_SUBNET_CIDR,
    ipv6SubnetCidr: 'fd70:696e:6572:66::/64',
    maxDevicesPerMember: 2,
    statePath,
    wgBackend,
    nowFn: () => currentNow
  });

  const startedInfo = await gateway.start();
  const httpHandle = await gateway.startHttpServer({ host: '127.0.0.1', port: 0 });
  assert.equal(startedInfo.gatewayEd25519Pub, gatewayIdentity.publicKeyHex);
  assert.equal(startedInfo.gatewayWgPubBase64, await wgBackend.getPublicKey());
  assert.deepEqual(startedInfo.dnsAddresses, ['10.66.0.1']);
  assert.equal(startedInfo.maxDevicesPerMember, 2);

  // 1. Verify Hypercore announcement feed
  const replica = await memberMesh.openRemoteReplica(startedInfo.gatewayFeedKeyHex, 'gw-ann', {
    valueEncoding: 'json'
  });
  for (let attempt = 0; attempt < 25 && replica.length < 1; attempt += 1) {
    await replica.update({ wait: false }).catch(() => {});
    if (replica.length < 1) await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(replica.length, 1);
  const ann = await replica.get(0);
  assert.equal(verifyVpnGatewayAnnouncement(ann), true);
  assert.equal(verifyVpnGatewayAnnouncement({ ...ann, wgEndpoint: '192.0.2.99:51820' }), false);

  // 2. Query info over HyperDHT and HTTP
  const dhtInfo = await sendVpnControlRequestOverDht({
    bootstrap: [bootstrap.endpoint],
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    request: { action: 'info' }
  });
  assert.equal(dhtInfo.ok, true);
  assert.equal(dhtInfo.wgEndpoint, '198.51.100.10:51820');

  const httpInfo = await sendVpnControlRequestOverHttp({
    controlUrl: httpHandle.url,
    action: 'info'
  });
  assert.equal(httpInfo.ok, true);
  assert.equal(httpInfo.gatewayWgPubBase64, startedInfo.gatewayWgPubBase64);

  // 3. Enroll alice's laptop over HyperDHT
  const enroll1 = createSignedVpnEnrollRequest({
    identity: alice,
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    deviceId: 'laptop',
    ttlSeconds: 3600,
    now: currentNow
  });
  const dhtEnrollRes = await sendVpnControlRequestOverDht({
    bootstrap: [bootstrap.endpoint],
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    request: enroll1.request
  });
  assert.equal(dhtEnrollRes.ok, true);
  assert.equal(dhtEnrollRes.peer.assignedIpv4, '10.66.0.2');
  assert.equal(dhtEnrollRes.peer.assignedIpv6, 'fd70:696e:6572:66::2');
  assert.deepEqual(wgBackend.peers.get(enroll1.device.wgPublicKeyBase64), [
    '10.66.0.2/32',
    'fd70:696e:6572:66::2/128'
  ]);

  // Verify peers.json mode 0600 & zero client IP / handshake / traffic log fields
  const stateStat = await stat(statePath);
  assert.equal(stateStat.mode & 0o777, 0o600);
  const savedState = JSON.parse(await readFile(statePath, 'utf8'));
  assert.equal(savedState.version, 1);
  assert.equal(savedState.peers.length, 1);
  assert.deepEqual(Object.keys(savedState.peers[0]).sort(), [
    'assignedIpv4',
    'assignedIpv6',
    'delegationCert',
    'deviceId',
    'expiresAt',
    'issuedAt',
    'memberId',
    'revokedAt',
    'wgPublicKeyBase64'
  ]);

  // 4. Security negative tests: replay, expired timestamp, wrong gateway key, bad sig, missing scope, expired cert, non-member
  const replayRes = await sendVpnControlRequestOverDht({
    bootstrap: [bootstrap.endpoint],
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    request: enroll1.request
  });
  assert.equal(replayRes.ok, false);
  assert.equal(replayRes.error, 'NONCE_REPLAY');

  const staleEnroll = createSignedVpnEnrollRequest({
    identity: alice,
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    deviceId: 'stale-dev',
    now: currentNow - 400
  });
  await assert.rejects(
    () => gateway.handleControlRequest(staleEnroll.request),
    (e) => e instanceof BridgeVerificationError && e.code === 'REQUEST_TIMESTAMP_EXPIRED'
  );

  const wrongGw = createSignedVpnEnrollRequest({
    identity: alice,
    gatewayEd25519Pub: generateEd25519Keypair().publicKeyHex,
    deviceId: 'wrong-gw',
    now: currentNow
  });
  await assert.rejects(
    () => gateway.handleControlRequest(wrongGw.request),
    (e) => e instanceof BridgeVerificationError && e.code === 'GATEWAY_KEY_MISMATCH'
  );

  const tamperedReq = {
    ...createSignedVpnEnrollRequest({
      identity: alice,
      gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
      deviceId: 'tamper',
      now: currentNow
    }).request,
    deviceId: 'tamper-mutated'
  };
  await assert.rejects(
    () => gateway.handleControlRequest(tamperedReq),
    (e) => e instanceof BridgeVerificationError && e.code === 'INVALID_REQUEST_SIGNATURE'
  );

  const wrongScopeCert = delegateDeviceSubkey(alice, {
    deviceId: 'mail-only',
    scopes: ['mail:send'],
    expiresAt: currentNow + 3600,
    now: currentNow
  });
  const wrongScopeBody = {
    action: 'enroll',
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    memberId: alice.id,
    deviceId: 'mail-only',
    delegationCert: wrongScopeCert.delegationCert,
    requestedAt: currentNow,
    nonce: 'nonce_wrong_scope_1234'
  };
  await assert.rejects(
    () =>
      gateway.handleControlRequest({
        ...wrongScopeBody,
        signature: signDomain(VPN_ENROLL_DOMAIN, wrongScopeBody, alice.ed25519SeedHex)
      }),
    (e) => e instanceof BridgePolicyError && e.code === 'MISSING_VPN_EXIT_SCOPE'
  );

  const expiredCertEnroll = createSignedVpnEnrollRequest({
    identity: alice,
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    deviceId: 'expired-cert',
    ttlSeconds: 100,
    now: currentNow - 200
  });
  // Re-sign outer request at currentNow with expired inner cert
  const expiredOuterBody = {
    ...expiredCertEnroll.request,
    requestedAt: currentNow
  };
  delete expiredOuterBody.signature;
  await assert.rejects(
    () =>
      gateway.handleControlRequest({
        ...expiredOuterBody,
        signature: signDomain(VPN_ENROLL_DOMAIN, expiredOuterBody, alice.ed25519SeedHex)
      }),
    (e) => e instanceof BridgeVerificationError && e.code === 'DELEGATION_CERT_EXPIRED'
  );

  const outsiderEnroll = createSignedVpnEnrollRequest({
    identity: outsider,
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    deviceId: 'rogue',
    now: currentNow
  });
  await assert.rejects(
    () =>
      sendVpnControlRequestOverHttp({
        controlUrl: httpHandle.url,
        action: 'enroll',
        request: outsiderEnroll.request
      }),
    (e) => e instanceof BridgeVerificationError && e.code === 'MEMBER_NOT_ACTIVE' && e.status === 403
  );

  // 5. Device rotation in place preserves IP and removes old wgPublicKeyBase64
  const rotateEnroll = createSignedVpnEnrollRequest({
    identity: alice,
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    deviceId: 'laptop',
    ttlSeconds: 7200,
    now: currentNow
  });
  const rotateRes = await sendVpnControlRequestOverHttp({
    controlUrl: httpHandle.url,
    action: 'enroll',
    request: rotateEnroll.request
  });
  assert.equal(rotateRes.peer.assignedIpv4, '10.66.0.2');
  assert.equal(wgBackend.peers.has(enroll1.device.wgPublicKeyBase64), false);
  assert.deepEqual(wgBackend.peers.get(rotateEnroll.device.wgPublicKeyBase64), [
    '10.66.0.2/32',
    'fd70:696e:6572:66::2/128'
  ]);

  // 6. Second device + maxDevicesPerMember=2 cap enforcement
  const phoneEnroll = createSignedVpnEnrollRequest({
    identity: alice,
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    deviceId: 'phone',
    ttlSeconds: 3600,
    now: currentNow
  });
  const phoneRes = await sendVpnControlRequestOverHttp({
    controlUrl: httpHandle.url,
    action: 'enroll',
    request: phoneEnroll.request
  });
  assert.equal(phoneRes.peer.assignedIpv4, '10.66.0.3');

  const thirdEnroll = createSignedVpnEnrollRequest({
    identity: alice,
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    deviceId: 'tablet',
    ttlSeconds: 3600,
    now: currentNow
  });
  await assert.rejects(
    () => gateway.handleControlRequest(thirdEnroll.request),
    (e) => e instanceof BridgePolicyError && e.code === 'MAX_DEVICES_EXCEEDED'
  );

  // 7. List & revoke device over HTTP/DHT
  const listRes = await sendVpnControlRequestOverHttp({
    controlUrl: httpHandle.url,
    action: 'list',
    request: createSignedVpnListRequest({
      identity: alice,
      gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
      now: currentNow
    })
  });
  assert.equal(listRes.ok, true);
  assert.equal(listRes.devices.length, 2);

  // Forged revocationCert for another member fails
  const badRevoke = {
    ...createSignedVpnRevokeRequest({
      identity: alice,
      gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
      deviceId: 'phone',
      now: currentNow
    }),
    revocationCert: revokeDeviceSubkey(bob, { deviceId: 'phone', now: currentNow })
  };
  const badRevokeBody = { ...badRevoke };
  delete badRevokeBody.signature;
  await assert.rejects(
    () =>
      gateway.handleControlRequest({
        ...badRevokeBody,
        signature: signDomain('cw:vpn-revoke:v1', badRevokeBody, alice.ed25519SeedHex)
      }),
    (e) => e instanceof BridgeVerificationError && e.code === 'INVALID_REVOCATION_CERT'
  );

  const revokeRes = await sendVpnControlRequestOverHttp({
    controlUrl: httpHandle.url,
    action: 'revoke',
    request: createSignedVpnRevokeRequest({
      identity: alice,
      gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
      deviceId: 'phone',
      now: currentNow
    })
  });
  assert.equal(revokeRes.ok, true);
  assert.equal(revokeRes.revoked, true);
  assert.equal(wgBackend.peers.has(phoneEnroll.device.wgPublicKeyBase64), false);
  assert.equal(wgBackend.peers.has(rotateEnroll.device.wgPublicKeyBase64), true);

  // 8. Enroll bob, then revoke bob's charter membership and verify reconcilePeers strips bob
  const bobEnroll = createSignedVpnEnrollRequest({
    identity: bob,
    gatewayEd25519Pub: gatewayIdentity.publicKeyHex,
    deviceId: 'bob-workstation',
    ttlSeconds: 3600,
    now: currentNow
  });
  await gateway.handleControlRequest(bobEnroll.request);
  assert.equal(wgBackend.peers.has(bobEnroll.device.wgPublicKeyBase64), true);

  ledger.applyEntry(
    createSignedCharterOp({
      seq: seq++,
      timestamp: currentNow + 1,
      type: 'REVOKE_MEMBERSHIP',
      payload: {
        memberId: bob.id,
        ruleCitation: '§4.2',
        evidenceDigest: 'sha256:test',
        reasonSummary: 'Account compromised',
        appealWindowSeconds: 86400
      },
      signers: [{ stewardId: 's1', seedHex: steward.seedHex }]
    })
  );
  const recAfterRevoke = await gateway.reconcilePeers();
  assert.equal(recAfterRevoke.removedCount, 1);
  assert.equal(wgBackend.peers.has(bobEnroll.device.wgPublicKeyBase64), false);

  // 9. Restart gateway from persisted peers.json into a fresh InMemoryWgBackend
  const gwPubBeforeRestart = await wgBackend.getPublicKey();
  await gateway.close();
  gateway = null;

  const freshBackend = new InMemoryWgBackend({ publicKeyBase64: gwPubBeforeRestart });
  gateway = new WireGuardVpnGateway({
    meshNode,
    charterLedger: ledger,
    gatewayIdentity: gatewayIdObj,
    gatewayId: 'gw-exit-1',
    name: 'pineroot-exit',
    region: 'us-east',
    wgEndpoint: '198.51.100.10:51820',
    subnetCidr: DEFAULT_VPN_SUBNET_CIDR,
    ipv6SubnetCidr: 'fd70:696e:6572:66::/64',
    maxDevicesPerMember: DEFAULT_VPN_MAX_DEVICES,
    statePath,
    wgBackend: freshBackend,
    nowFn: () => currentNow
  });
  await gateway.start();
  assert.equal(freshBackend.peers.size, 1);
  assert.deepEqual(freshBackend.peers.get(rotateEnroll.device.wgPublicKeyBase64), [
    '10.66.0.2/32',
    'fd70:696e:6572:66::2/128'
  ]);

  // 10. Expiry reconciliation removes alice's laptop once currentNow passes expiresAt
  currentNow += 8000;
  const recExpired = await gateway.reconcilePeers();
  assert.equal(recExpired.removedCount, 1);
  assert.equal(freshBackend.peers.size, 0);
});
