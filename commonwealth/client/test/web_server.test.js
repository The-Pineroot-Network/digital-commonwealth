'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const {
  createLoopbackAppServer,
  LoopbackSecurityError,
  isLoopbackHost
} = require('../web_server');

function httpRequest(port, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: options.connectHost || '127.0.0.1',
        port,
        path: options.path || '/',
        method: options.method || 'GET',
        headers: options.headers || {}
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text,
            json
          });
        });
      }
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

function createStubSession() {
  const members = [
    {
      id: 'alice-member-id',
      label: 'alice',
      ed25519Pub: 'a'.repeat(64),
      x25519Pub: 'b'.repeat(64),
      mailOutboxFeedKey: 'c'.repeat(64)
    }
  ];

  const rooms = [];
  const roomMessages = new Map();
  const mail = [];
  const repos = [];
  const vpnGateways = [];
  const vpnDevices = [];
  const vpnConfigs = new Map();

  return {
    async getStatus() {
      return {
        id: 'founder-member-id',
        label: 'founder',
        ed25519Pub: '1'.repeat(64),
        x25519Pub: '2'.repeat(64),
        bootstrapEndpoints: ['127.0.0.1:49730'],
        activePeerConnections: 1,
        mailOutboxFeedKeyHex: '3'.repeat(64),
        channelsOutboxFeedKeyHex: '4'.repeat(64)
      };
    },
    async syncNetwork(opts = {}) {
      return { syncedPeers: members.length, opts };
    },
    async listMembers() {
      return members;
    },
    async addKnownPeer(peer) {
      if (!peer || !peer.id) {
        const err = new Error('Peer id is required');
        err.code = 'INVALID_PEER';
        throw err;
      }
      members.push(peer);
      return peer;
    },
    async listRooms() {
      return rooms;
    },
    async createRoom(body) {
      const room = {
        slug: body.slug,
        title: body.title || body.slug,
        visibility: body.visibility || 'private',
        epoch: 1,
        memberIds: body.memberIds || []
      };
      rooms.push(room);
      roomMessages.set(room.slug, []);
      return room;
    },
    async syncRoomKeys(body = {}) {
      return { syncedCount: 1, senderFeedKeys: body.senderFeedKeys || [] };
    },
    async watchRoomFeed({ slug, writerFeedKey }) {
      return { slug, writerFeedKey, watching: true };
    },
    async readRoomMessages({ slug, writerFeedKeys = [] }) {
      if (!roomMessages.has(slug)) {
        const err = new Error('Room does not exist');
        err.code = 'CHANNEL_NOT_FOUND';
        throw err;
      }
      return {
        slug,
        writerFeedKeys,
        messages: roomMessages.get(slug)
      };
    },
    async postRoomMessage({ slug, text, acknowledgePublicArchive }) {
      const room = rooms.find((r) => r.slug === slug);
      if (!room) {
        const err = new Error('Room does not exist');
        err.code = 'CHANNEL_NOT_FOUND';
        throw err;
      }
      if (room.visibility === 'public-archive' && !acknowledgePublicArchive) {
        const err = new Error('PUBLIC_ARCHIVE_CONSENT_REQUIRED');
        err.code = 'PUBLIC_ARCHIVE_CONSENT_REQUIRED';
        throw err;
      }
      const msg = {
        slug,
        authorId: 'founder-member-id',
        authorHandle: 'founder',
        text,
        epoch: room.epoch,
        postedAt: 1733730000000,
        signature: 'sig-hex'
      };
      roomMessages.get(slug).push(msg);
      return msg;
    },
    async listMail({ box = 'all' } = {}) {
      const filtered =
        box === 'all' ? mail : mail.filter((m) => m.box === box);
      return { box, messages: filtered };
    },
    async sendMail(body) {
      const isExternal = String(body.to || '').includes('@');
      if (isExternal && body.acknowledgeUnencryptedGateway !== true) {
        const err = new Error('EXTERNAL_GATEWAY_CONSENT_REQUIRED');
        err.code = 'EXTERNAL_GATEWAY_CONSENT_REQUIRED';
        throw err;
      }
      const item = {
        messageId: `msg-${mail.length + 1}`,
        box: 'sent',
        from: 'founder',
        to: body.to,
        subject: body.subject,
        body: body.body,
        sentAtMs: 1733730000000,
        confidentialityIndicator: isExternal
          ? 'EXTERNAL-UNENCRYPTED-GATEWAY'
          : 'INTERNAL-E2EE'
      };
      mail.push(item);
      return item;
    },
    async syncMail(body = {}) {
      return { syncedCount: 0, senderFeedKeys: body.senderFeedKeys || [] };
    },
    async listRepos() {
      return repos;
    },
    async publishRepo(body) {
      const repo = {
        repoSlug: body.repoSlug,
        description: body.description || '',
        headCommit: 'abc123def456',
        bundleSha256: '5'.repeat(64),
        feedKeyHex: '6'.repeat(64)
      };
      repos.push(repo);
      return repo;
    },
    async cloneRepo(body) {
      return {
        repoSlug: 'cloned-repo',
        feedKeyHex: body.feedKeyHex,
        targetDir: body.targetDir,
        headCommit: 'abc123def456',
        bundleSha256: '5'.repeat(64)
      };
    },
    listVpnGateways() {
      return vpnGateways;
    },
    async registerVpnGateway(body) {
      const gw = {
        name: body.name,
        gatewayEd25519Pub: body.gatewayEd25519Pub,
        controlUrl: body.controlUrl || null,
        feedKeyHex: body.feedKeyHex || null,
        region: body.region || '',
        wgEndpoint: body.wgEndpoint || '198.51.100.10:51820',
        gatewayWgPubBase64: 'A'.repeat(43) + '=',
        dnsAddresses: body.dnsAddresses || ['10.66.0.1'],
        maxDevicesPerMember: 5
      };
      vpnGateways.push(gw);
      return gw;
    },
    async syncVpnGateways(body = {}) {
      return {
        syncedCount: Array.isArray(body.gatewayFeedKeys) ? body.gatewayFeedKeys.length : 0,
        gateways: vpnGateways
      };
    },
    async listVpnDevices({ gateway = null, remote = false } = {}) {
      return vpnDevices
        .filter((d) => !gateway || d.gatewayName === gateway)
        .map((d) => ({ ...d, remoteChecked: remote }));
    },
    async enrollVpnDevice(body) {
      const gw = vpnGateways.find((g) => g.name === body.gateway);
      if (!gw) {
        const err = new Error('Unknown VPN gateway');
        err.code = 'VPN_GATEWAY_NOT_FOUND';
        throw err;
      }
      const configText = `[Interface]\nPrivateKey = ${'B'.repeat(43)}=\nAddress = 10.66.0.2/24\n\n[Peer]\nPublicKey = ${gw.gatewayWgPubBase64}\nEndpoint = ${gw.wgEndpoint}\nAllowedIPs = 0.0.0.0/0, ::/0\n`;
      const device = {
        deviceId: body.deviceId,
        gatewayName: gw.name,
        gatewayEd25519Pub: gw.gatewayEd25519Pub,
        wgPublicKeyBase64: 'C'.repeat(43) + '=',
        assignedIpv4: '10.66.0.2',
        assignedIpv6: null,
        wgEndpoint: gw.wgEndpoint,
        dnsAddresses: gw.dnsAddresses,
        configPath: `/tmp/${gw.name}-${body.deviceId}.conf`,
        issuedAt: 1733730000,
        expiresAt: 1733730000 + (body.ttlDays || 90) * 86400,
        revokedAt: null
      };
      vpnDevices.push(device);
      const qr = { version: 2, size: 25, modules: Array.from({ length: 25 }, () => new Array(25).fill(0)) };
      vpnConfigs.set(`${gw.name}:${body.deviceId}`, { device, configText, qr });
      return { device, gateway: gw, configText, configPath: device.configPath, qr };
    },
    async getVpnDeviceConfig({ gateway, deviceId }) {
      const found = vpnConfigs.get(`${gateway}:${deviceId}`);
      if (!found) {
        const err = new Error('VPN device config not found');
        err.code = 'VPN_DEVICE_NOT_FOUND';
        throw err;
      }
      return found;
    },
    async revokeVpnDevice({ gateway, deviceId }) {
      const dev = vpnDevices.find((d) => d.gatewayName === gateway && d.deviceId === deviceId);
      if (!dev) {
        const err = new Error('VPN device not found');
        err.code = 'VPN_DEVICE_NOT_FOUND';
        throw err;
      }
      dev.revokedAt = 1733730500;
      vpnConfigs.delete(`${gateway}:${deviceId}`);
      return { ok: true, deviceId, gatewayName: gateway, revoked: true, revokedAt: dev.revokedAt };
    }
  };
}

test('isLoopbackHost and createLoopbackAppServer reject non-loopback binds', async () => {
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('::1'), true);
  assert.equal(isLoopbackHost('[::1]'), true);
  assert.equal(isLoopbackHost('localhost'), true);
  assert.equal(isLoopbackHost('0.0.0.0'), false);
  assert.equal(isLoopbackHost('192.168.1.5'), false);
  assert.equal(isLoopbackHost('::'), false);

  const session = createStubSession();
  for (const badHost of ['0.0.0.0', '192.168.1.5', '::', '203.0.113.10']) {
    await assert.rejects(
      () => createLoopbackAppServer({ session, host: badHost, port: 0 }),
      (err) => {
        assert.ok(err instanceof LoopbackSecurityError);
        assert.equal(err.code, 'ERR_NON_LOOPBACK_BIND_FORBIDDEN');
        return true;
      }
    );
  }
});

test('Host header rebinding protection, token launch cookie, CSP, and CSRF enforcement', async () => {
  const session = createStubSession();
  const app = await createLoopbackAppServer({ session, host: '127.0.0.1', port: 0 });

  try {
    assert.ok(app.port > 0);
    assert.ok(app.sessionToken.length >= 32);
    assert.equal(app.url, `http://127.0.0.1:${app.port}/`);
    assert.equal(app.launchUrl, `http://127.0.0.1:${app.port}/launch?token=${app.sessionToken}`);

    // Bad Host header rejected with 403 FORBIDDEN_HOST
    const badHostRes = await httpRequest(app.port, {
      path: '/api/status',
      headers: { Host: 'evil.example.com' }
    });
    assert.equal(badHostRes.status, 403);
    assert.equal(badHostRes.json.ok, false);
    assert.equal(badHostRes.json.error.code, 'FORBIDDEN_HOST');
    assert.equal(badHostRes.headers['access-control-allow-origin'], undefined);

    // Unauthenticated / and /api/status return 401
    const unauthRoot = await httpRequest(app.port, {
      path: '/',
      headers: { Host: `127.0.0.1:${app.port}` }
    });
    assert.equal(unauthRoot.status, 401);
    assert.match(unauthRoot.text, /cw app/);

    const unauthApi = await httpRequest(app.port, {
      path: '/api/status',
      headers: { Host: `127.0.0.1:${app.port}` }
    });
    assert.equal(unauthApi.status, 401);

    // Wrong launch token returns 401
    const badLaunch = await httpRequest(app.port, {
      path: '/launch?token=wrong-token',
      headers: { Host: `127.0.0.1:${app.port}` }
    });
    assert.equal(badLaunch.status, 401);

    // Valid launch token sets HttpOnly; SameSite=Strict cookie and redirects 302 to /
    const launchRes = await httpRequest(app.port, {
      path: `/launch?token=${app.sessionToken}`,
      headers: { Host: `127.0.0.1:${app.port}` }
    });
    assert.equal(launchRes.status, 302);
    assert.equal(launchRes.headers.location, '/');
    const setCookie = launchRes.headers['set-cookie'][0];
    assert.match(setCookie, new RegExp(`^cw_session=${app.sessionToken};`));
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);

    const cookiePair = `cw_session=${app.sessionToken}`;

    // Static assets succeed with strict CSP and security headers
    const expectedCsp =
      "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

    for (const [assetPath, expectedType] of [
      ['/', 'text/html'],
      ['/app.css', 'text/css'],
      ['/app.js', 'application/javascript']
    ]) {
      const res = await httpRequest(app.port, {
        path: assetPath,
        headers: {
          Host: `127.0.0.1:${app.port}`,
          Cookie: cookiePair
        }
      });
      assert.equal(res.status, 200);
      assert.ok(res.headers['content-type'].startsWith(expectedType));
      assert.equal(res.headers['content-security-policy'], expectedCsp);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['x-frame-options'], 'DENY');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.equal(res.headers['access-control-allow-origin'], undefined);
    }

    // POST without X-CW-Request: 1 rejected with 403 CSRF_HEADER_REQUIRED
    const csrfFail = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/rooms',
      headers: {
        Host: `127.0.0.1:${app.port}`,
        Cookie: cookiePair,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ slug: 'general', title: 'General' })
    });
    assert.equal(csrfFail.status, 403);
    assert.equal(csrfFail.json.ok, false);
    assert.equal(csrfFail.json.error.code, 'CSRF_HEADER_REQUIRED');

    // Oversized body rejected with 413
    const tooLarge = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/rooms',
      headers: {
        Host: `127.0.0.1:${app.port}`,
        Cookie: cookiePair,
        'X-CW-Request': '1',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ slug: 'big', title: 'x'.repeat(1048600) })
    });
    assert.equal(tooLarge.status, 413);
  } finally {
    await app.close();
  }
});

test('REST API round-trips and error status mapping', async () => {
  const session = createStubSession();
  const app = await createLoopbackAppServer({ session, host: '127.0.0.1', port: 0 });

  const headers = {
    Host: `127.0.0.1:${app.port}`,
    'X-CW-Token': app.sessionToken
  };
  const postHeaders = {
    ...headers,
    'Content-Type': 'application/json',
    'X-CW-Request': '1'
  };

  try {
    // Status & sync
    const statusRes = await httpRequest(app.port, { path: '/api/status', headers });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.ok, true);
    assert.equal(statusRes.json.status.label, 'founder');

    const syncRes = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/sync',
      headers: postHeaders,
      body: '{}'
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.ok, true);
    assert.equal(syncRes.json.syncedPeers, 1);

    // Peers
    const peersBefore = await httpRequest(app.port, { path: '/api/peers', headers });
    assert.equal(peersBefore.status, 200);
    assert.equal(peersBefore.json.members.length, 1);

    const addPeerRes = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/peers',
      headers: postHeaders,
      body: JSON.stringify({
        id: 'bob-member-id',
        label: 'bob',
        ed25519Pub: 'd'.repeat(64),
        x25519Pub: 'e'.repeat(64)
      })
    });
    assert.equal(addPeerRes.status, 200);
    assert.equal(addPeerRes.json.peer.label, 'bob');

    // Rooms: create, watch, sync, post, read
    const createRoomRes = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/rooms',
      headers: postHeaders,
      body: JSON.stringify({
        slug: 'town-hall',
        title: 'Town Hall',
        memberIds: ['alice-member-id'],
        visibility: 'private'
      })
    });
    assert.equal(createRoomRes.status, 200);
    assert.equal(createRoomRes.json.room.slug, 'town-hall');

    const watchRes = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/rooms/watch',
      headers: postHeaders,
      body: JSON.stringify({ slug: 'town-hall', writerFeedKey: '7'.repeat(64) })
    });
    assert.equal(watchRes.status, 200);
    assert.equal(watchRes.json.watching, true);

    const postMsgRes = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/rooms/town-hall/messages',
      headers: postHeaders,
      body: JSON.stringify({ text: 'Hello from Pineroot.' })
    });
    assert.equal(postMsgRes.status, 200);
    assert.equal(postMsgRes.json.message.text, 'Hello from Pineroot.');

    const readMsgRes = await httpRequest(app.port, {
      path: `/api/rooms/town-hall/messages?writers=${'7'.repeat(64)}`,
      headers
    });
    assert.equal(readMsgRes.status, 200);
    assert.equal(readMsgRes.json.messages.length, 1);
    assert.deepEqual(readMsgRes.json.writerFeedKeys, ['7'.repeat(64)]);

    // 404 on missing room
    const missingRoom = await httpRequest(app.port, {
      path: '/api/rooms/nonexistent/messages',
      headers
    });
    assert.equal(missingRoom.status, 404);
    assert.equal(missingRoom.json.error.code, 'CHANNEL_NOT_FOUND');

    // Mail: internal + external consent enforcement
    const internalMail = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/mail/send',
      headers: postHeaders,
      body: JSON.stringify({
        to: 'alice',
        subject: 'Charter draft',
        body: 'Ready for review.'
      })
    });
    assert.equal(internalMail.status, 200);
    assert.equal(internalMail.json.result.confidentialityIndicator, 'INTERNAL-E2EE');

    const externalNoConsent = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/mail/send',
      headers: postHeaders,
      body: JSON.stringify({
        to: 'friend@example.org',
        subject: 'External note',
        body: 'Plaintext gateway test.',
        acknowledgeUnencryptedGateway: false
      })
    });
    assert.equal(externalNoConsent.status, 403);
    assert.equal(externalNoConsent.json.error.code, 'EXTERNAL_GATEWAY_CONSENT_REQUIRED');

    const mailList = await httpRequest(app.port, { path: '/api/mail?box=sent', headers });
    assert.equal(mailList.status, 200);
    assert.equal(mailList.json.messages.length, 1);

    // Repos: publish + list + clone
    const pubRepo = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/repos/publish',
      headers: postHeaders,
      body: JSON.stringify({
        repoDir: '/tmp/sample-repo',
        repoSlug: 'sample-repo',
        description: 'Sample code bundle'
      })
    });
    assert.equal(pubRepo.status, 200);
    assert.equal(pubRepo.json.repo.repoSlug, 'sample-repo');

    const listRepos = await httpRequest(app.port, { path: '/api/repos', headers });
    assert.equal(listRepos.status, 200);
    assert.equal(listRepos.json.repos.length, 1);

    const cloneRepo = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/repos/clone',
      headers: postHeaders,
      body: JSON.stringify({
        feedKeyHex: '6'.repeat(64),
        targetDir: '/tmp/sample-clone'
      })
    });
    assert.equal(cloneRepo.status, 200);
    assert.equal(cloneRepo.json.repo.targetDir, '/tmp/sample-clone');

    // VPN routes: auth, CSRF, gateways, enroll, devices, config, revoke
    const vpnUnauth = await httpRequest(app.port, {
      path: '/api/vpn/gateways',
      headers: { Host: `127.0.0.1:${app.port}` }
    });
    assert.equal(vpnUnauth.status, 401);

    const vpnCsrfFail = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/vpn/enroll',
      headers: {
        ...headers,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ gateway: 'exit-us', deviceId: 'phone' })
    });
    assert.equal(vpnCsrfFail.status, 403);
    assert.equal(vpnCsrfFail.json.error.code, 'CSRF_HEADER_REQUIRED');

    const regGw = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/vpn/gateways',
      headers: postHeaders,
      body: JSON.stringify({
        name: 'exit-us',
        gatewayEd25519Pub: '8'.repeat(64),
        region: 'us-east'
      })
    });
    assert.equal(regGw.status, 200);
    assert.equal(regGw.json.gateway.name, 'exit-us');

    const syncGw = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/vpn/gateways',
      headers: postHeaders,
      body: JSON.stringify({ sync: true, gatewayFeedKeys: ['9'.repeat(64)] })
    });
    assert.equal(syncGw.status, 200);
    assert.equal(syncGw.json.syncedCount, 1);

    const listGw = await httpRequest(app.port, { path: '/api/vpn/gateways', headers });
    assert.equal(listGw.status, 200);
    assert.equal(listGw.json.gateways.length, 1);

    const enrollVpn = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/vpn/enroll',
      headers: postHeaders,
      body: JSON.stringify({ gateway: 'exit-us', deviceId: 'phone', ttlDays: 30 })
    });
    assert.equal(enrollVpn.status, 200);
    assert.equal(enrollVpn.json.device.deviceId, 'phone');
    assert.match(enrollVpn.json.configText, /\[Interface\]/);
    assert.ok(Array.isArray(enrollVpn.json.qr.modules));

    const listVpn = await httpRequest(app.port, {
      path: '/api/vpn/devices?gateway=exit-us&remote=1',
      headers
    });
    assert.equal(listVpn.status, 200);
    assert.equal(listVpn.json.devices.length, 1);
    assert.equal(listVpn.json.devices[0].remoteChecked, true);

    const getCfg = await httpRequest(app.port, {
      path: '/api/vpn/config?gateway=exit-us&device=phone',
      headers
    });
    assert.equal(getCfg.status, 200);
    assert.match(getCfg.json.configText, /Endpoint = 198\.51\.100\.10:51820/);

    const revokeVpn = await httpRequest(app.port, {
      method: 'POST',
      path: '/api/vpn/revoke',
      headers: postHeaders,
      body: JSON.stringify({ gateway: 'exit-us', deviceId: 'phone' })
    });
    assert.equal(revokeVpn.status, 200);
    assert.equal(revokeVpn.json.revoked, true);

    const missingCfg = await httpRequest(app.port, {
      path: '/api/vpn/config?gateway=exit-us&device=phone',
      headers
    });
    assert.equal(missingCfg.status, 404);
    assert.equal(missingCfg.json.error.code, 'VPN_DEVICE_NOT_FOUND');
  } finally {
    await app.close();
  }
});

test('UI assets obey anti-slop, CSP, and paper-and-pine craft invariants', async () => {
  const uiDir = path.resolve(__dirname, '../ui');
  const [css, html, js] = await Promise.all([
    fs.readFile(path.join(uiDir, 'app.css'), 'utf8'),
    fs.readFile(path.join(uiDir, 'index.html'), 'utf8'),
    fs.readFile(path.join(uiDir, 'app.js'), 'utf8')
  ]);

  // No pill radii
  assert.equal(/999px|9999px|50px|border-radius:\s*50%/.test(css), false);
  // No gradients, box shadows, or heavy font weights
  assert.equal(/linear-gradient|radial-gradient|box-shadow/.test(css), false);
  assert.equal(/font-weight:\s*(700|800|900)/.test(css), false);

  // No raw hex colors outside :root blocks
  const cssWithoutRoot = css.replace(/:root\s*\{[^}]*\}/g, '');
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(cssWithoutRoot), false);

  // Only <script src="/app.js" defer></script> in index.html, no inline scripts
  const scriptTags = html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) || [];
  assert.deepEqual(scriptTags, ['<script src="/app.js" defer></script>']);
  assert.equal(/\son[a-z]+=/i.test(html), false);

  // VPN UI tab, panel, forms, and strict-CSP QR rendering (no innerHTML)
  assert.match(html, /id="tab-vpn"[^>]*data-view="vpn"/);
  assert.match(html, /id="panel-vpn"/);
  assert.match(html, /id="vpn-gateway-form"/);
  assert.match(html, /id="vpn-sync-btn"/);
  assert.match(html, /id="vpn-enroll-form"/);
  assert.match(html, /id="vpn-devices-list"/);
  assert.match(html, /id="vpn-config-card"/);
  assert.match(html, /id="vpn-qr-container"/);
  assert.equal(js.includes('innerHTML'), false);
  assert.equal(js.includes('http://www.w3.org/2000/svg'), true);
  assert.equal(js.includes('createElementNS'), true);

  // No em-dashes, no exclamation marks in UI prose, no emoji
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  for (const content of [css, html, js]) {
    assert.equal(content.includes('—'), false);
    assert.equal(emojiRegex.test(content), false);
  }
  const htmlProse = html
    .replace(/<!DOCTYPE\s+html>/i, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  assert.equal(htmlProse.includes('!'), false);
  assert.equal(js.includes('!'), true); // JS logical negation ! is code syntax; check no UI string literal exclamation marks:
  const jsStrings = js.match(/(['"`])(?:\\.|(?!\1).)*\1/g) || [];
  for (const literal of jsStrings) {
    assert.equal(literal.includes('!'), false, `Unexpected exclamation mark in JS string: ${literal}`);
  }
});

test('real MemberClientSession integrates end-to-end with createLoopbackAppServer over 127.0.0.1 HTTP', async (t) => {
  const os = require('node:os');
  const { BootstrapNode } = require('../../packages/mesh');
  const { createMemberIdentity, exportPortableIdentityBundle } = require('../../packages/charter');
  const { MemberClientSession } = require('../index');

  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-loopback-live-'));
  const bootstrapNode = new BootstrapNode({ host: '127.0.0.1', port: 0 });
  await bootstrapNode.start();
  const bootstrapEp = bootstrapNode.endpoint;

  let session = null;
  let app = null;
  t.after(async () => {
    if (app) await app.close();
    if (session) await session.close();
    await bootstrapNode.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  const memberDir = path.join(tmpRoot, 'alice');
  await fs.mkdir(memberDir, { recursive: true, mode: 0o700 });
  const passphrase = 'pine-roots-passphrase';
  const identity = createMemberIdentity({ label: 'alice' });
  const encrypted = exportPortableIdentityBundle(identity, passphrase);
  await fs.writeFile(
    path.join(memberDir, 'identity.encrypted.json'),
    JSON.stringify(encrypted, null, 2),
    { mode: 0o600 }
  );

  session = await MemberClientSession.open({
    memberDir,
    passphrase,
    bootstrap: [bootstrapEp]
  });
  app = await createLoopbackAppServer({
    session,
    host: '127.0.0.1',
    port: 0
  });

  const headers = {
    Host: `127.0.0.1:${app.port}`,
    Authorization: `Bearer ${app.sessionToken}`,
    'X-CW-Request': '1',
    'Content-Type': 'application/json'
  };

  const statusRes = await httpRequest(app.port, {
    path: '/api/status',
    headers: { Host: headers.Host, Authorization: headers.Authorization }
  });
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.json.status.member.label, 'alice');
  assert.ok(statusRes.json.status.outboxFeeds.mailOutboxFeedKeyHex);

  const createRes = await httpRequest(app.port, {
    method: 'POST',
    path: '/api/rooms',
    headers,
    body: JSON.stringify({
      slug: 'fellowship',
      title: 'Fellowship Hall',
      publicArchiveOptIn: false
    })
  });
  assert.equal(createRes.status, 200);
  assert.equal(createRes.json.room.visibility, 'private');

  const postRes = await httpRequest(app.port, {
    method: 'POST',
    path: '/api/rooms/fellowship/messages',
    headers,
    body: JSON.stringify({ text: 'Rooted in liberty.' })
  });
  assert.equal(postRes.status, 200);

  const readRes = await httpRequest(app.port, {
    path: '/api/rooms/fellowship/messages',
    headers: { Host: headers.Host, Authorization: headers.Authorization }
  });
  assert.equal(readRes.status, 200);
  assert.equal(readRes.json.messages.length, 1);
  assert.equal(readRes.json.messages[0].text, 'Rooted in liberty.');
  assert.equal(readRes.json.messages[0].authorLabel, 'alice');
});
