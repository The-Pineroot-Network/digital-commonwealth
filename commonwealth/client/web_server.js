'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const UI_DIR = path.join(__dirname, 'ui');
const MAX_BODY_BYTES = 1048576; // 1 MiB

const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store'
});

const STATIC_ROUTES = Object.freeze({
  '/': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
  '/app.css': { file: 'app.css', contentType: 'text/css; charset=utf-8' },
  '/app.js': { file: 'app.js', contentType: 'application/javascript; charset=utf-8' }
});

/**
 * Error thrown when loopback binding or token setup violates local security policy.
 */
class LoopbackSecurityError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'LoopbackSecurityError';
    this.code = code;
  }
}

/**
 * Returns true only for permitted loopback host strings.
 *
 * @param {unknown} host
 * @returns {boolean}
 */
function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const normalized = host.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '[::1]' ||
    normalized === 'localhost'
  );
}

function timingSafeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractHostFromHeader(rawHost) {
  if (typeof rawHost !== 'string') return null;
  const trimmed = rawHost.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx < 0) return null;
    const hostPart = trimmed.slice(0, closeIdx + 1);
    const rest = trimmed.slice(closeIdx + 1);
    if (rest.length > 0 && !/^:\d+$/.test(rest)) return null;
    return hostPart;
  }

  if (trimmed === '::1') return '::1';

  const firstColon = trimmed.indexOf(':');
  if (firstColon === -1) return trimmed;
  if (firstColon !== trimmed.lastIndexOf(':')) return null;

  const hostPart = trimmed.slice(0, firstColon);
  const portPart = trimmed.slice(firstColon + 1);
  if (!/^\d+$/.test(portPart)) return null;
  return hostPart;
}

function parseCookies(cookieHeader) {
  const result = {};
  if (typeof cookieHeader !== 'string' || cookieHeader.length === 0) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (name) result[name] = val;
  }
  return result;
}

function isRequestAuthenticated(req, sessionToken) {
  const cookies = parseCookies(req.headers.cookie);
  if (timingSafeEqualStrings(cookies.cw_session, sessionToken)) {
    return true;
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)) {
    const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (timingSafeEqualStrings(bearerToken, sessionToken)) {
      return true;
    }
  }

  const tokenHeader = req.headers['x-cw-token'];
  if (typeof tokenHeader === 'string' && timingSafeEqualStrings(tokenHeader.trim(), sessionToken)) {
    return true;
  }

  return false;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body, 'utf8'),
    ...extraHeaders
  });
  res.end(body);
}

function sendHtml(res, statusCode, html, extraHeaders = {}) {
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html, 'utf8'),
    ...extraHeaders
  });
  res.end(html);
}

function sendErrorJson(res, statusCode, code, message) {
  sendJson(res, statusCode, { ok: false, error: { code, message } });
}

function mapSessionErrorStatus(err) {
  const code = String((err && (err.code || err.name)) || 'CLIENT_ERROR');
  const message = String((err && err.message) || 'Client request failed');
  const combined = `${code} ${message}`.toUpperCase();

  if (/_NOT_FOUND\b/.test(combined)) return 404;
  if (/CONSENT|DOWNGRADE|FORBIDDEN/.test(combined)) return 403;
  return 400;
}

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 1048576 byte limit');
    this.name = 'PayloadTooLargeError';
    this.code = 'PAYLOAD_TOO_LARGE';
  }
}

class InvalidJsonBodyError extends Error {
  constructor() {
    super('Request body must be valid JSON');
    this.name = 'InvalidJsonBodyError';
    this.code = 'INVALID_JSON';
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      req.resume();
      reject(new PayloadTooLargeError());
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        chunks.length = 0;
        req.resume();
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new InvalidJsonBodyError());
          return;
        }
        resolve(parsed);
      } catch {
        reject(new InvalidJsonBodyError());
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

const UNAUTHENTICATED_HTML = [
  '<!DOCTYPE html>',
  '<html lang="en">',
  '<head><meta charset="utf-8"><title>The Pineroot Network</title></head>',
  '<body>',
  '<main>',
  '<h1>The Pineroot Network</h1>',
  '<p>Session authentication is required to open the local member client.</p>',
  '<p>Open the launch URL printed by <code>cw app</code> in your terminal to establish a loopback session.</p>',
  '</main>',
  '</body>',
  '</html>'
].join('\n');

async function handleApiRoute(req, res, pathname, url, session) {
  const method = req.method || 'GET';
  let body = {};

  if (method === 'POST') {
    if (req.headers['x-cw-request'] !== '1') {
      sendErrorJson(res, 403, 'CSRF_HEADER_REQUIRED', 'Missing X-CW-Request header');
      return;
    }
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      sendErrorJson(res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must start with application/json');
      return;
    }
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendErrorJson(res, 413, err.code, err.message);
        return;
      }
      if (err instanceof InvalidJsonBodyError) {
        sendErrorJson(res, 400, err.code, err.message);
        return;
      }
      throw err;
    }
  }

  try {
    if (method === 'GET' && pathname === '/api/status') {
      sendJson(res, 200, { ok: true, status: await session.getStatus() });
      return;
    }
    if (method === 'POST' && pathname === '/api/sync') {
      sendJson(res, 200, { ok: true, ...(await session.syncNetwork(body)) });
      return;
    }
    if (method === 'GET' && pathname === '/api/peers') {
      sendJson(res, 200, { ok: true, members: await session.listMembers() });
      return;
    }
    if (method === 'POST' && pathname === '/api/peers') {
      sendJson(res, 200, { ok: true, peer: await session.addKnownPeer(body) });
      return;
    }
    if (method === 'GET' && pathname === '/api/rooms') {
      sendJson(res, 200, { ok: true, rooms: await session.listRooms() });
      return;
    }
    if (method === 'POST' && pathname === '/api/rooms') {
      sendJson(res, 200, { ok: true, room: await session.createRoom(body) });
      return;
    }
    if (method === 'POST' && pathname === '/api/rooms/sync') {
      sendJson(res, 200, { ok: true, ...(await session.syncRoomKeys(body)) });
      return;
    }
    if (method === 'POST' && pathname === '/api/rooms/watch') {
      sendJson(res, 200, { ok: true, ...(await session.watchRoomFeed(body)) });
      return;
    }

    const roomMessagesMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/messages$/);
    if (roomMessagesMatch) {
      const slug = decodeURIComponent(roomMessagesMatch[1]);
      if (method === 'GET') {
        const writersRaw = url.searchParams.get('writers') || '';
        const writerFeedKeys = writersRaw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean);
        sendJson(res, 200, {
          ok: true,
          ...(await session.readRoomMessages({ slug, writerFeedKeys }))
        });
        return;
      }
      if (method === 'POST') {
        sendJson(res, 200, {
          ok: true,
          message: await session.postRoomMessage({
            slug,
            text: body.text,
            acknowledgePublicArchive: Boolean(body.acknowledgePublicArchive)
          })
        });
        return;
      }
    }

    if (method === 'GET' && pathname === '/api/mail') {
      const box = url.searchParams.get('box') || 'all';
      sendJson(res, 200, { ok: true, ...(await session.listMail({ box })) });
      return;
    }
    if (method === 'POST' && pathname === '/api/mail/send') {
      sendJson(res, 200, { ok: true, result: await session.sendMail(body) });
      return;
    }
    if (method === 'POST' && pathname === '/api/mail/sync') {
      sendJson(res, 200, { ok: true, ...(await session.syncMail(body)) });
      return;
    }
    if (method === 'GET' && pathname === '/api/repos') {
      sendJson(res, 200, { ok: true, repos: await session.listRepos() });
      return;
    }
    if (method === 'POST' && pathname === '/api/repos/publish') {
      sendJson(res, 200, { ok: true, repo: await session.publishRepo(body) });
      return;
    }
    if (method === 'POST' && pathname === '/api/repos/clone') {
      sendJson(res, 200, { ok: true, repo: await session.cloneRepo(body) });
      return;
    }
    if (method === 'GET' && pathname === '/api/vpn/gateways') {
      sendJson(res, 200, { ok: true, gateways: await session.listVpnGateways() });
      return;
    }
    if (method === 'POST' && pathname === '/api/vpn/gateways') {
      if (body.sync === true) {
        sendJson(res, 200, { ok: true, ...(await session.syncVpnGateways(body)) });
      } else {
        sendJson(res, 200, { ok: true, gateway: await session.registerVpnGateway(body) });
      }
      return;
    }
    if (method === 'GET' && pathname === '/api/vpn/devices') {
      const gateway = url.searchParams.get('gateway') || null;
      const remote = url.searchParams.get('remote') === '1';
      sendJson(res, 200, { ok: true, devices: await session.listVpnDevices({ gateway, remote }) });
      return;
    }
    if (method === 'POST' && pathname === '/api/vpn/enroll') {
      sendJson(res, 200, { ok: true, ...(await session.enrollVpnDevice(body)) });
      return;
    }
    if (method === 'POST' && pathname === '/api/vpn/revoke') {
      sendJson(res, 200, { ok: true, ...(await session.revokeVpnDevice(body)) });
      return;
    }
    if (method === 'GET' && pathname === '/api/vpn/config') {
      const gateway = url.searchParams.get('gateway') || '';
      const device = url.searchParams.get('device') || '';
      const result = await session.getVpnDeviceConfig({ gateway, deviceId: device });
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    sendErrorJson(res, 404, 'NOT_FOUND', 'API endpoint not found');
  } catch (err) {
    const status = mapSessionErrorStatus(err);
    const code = String((err && (err.code || err.name)) || 'CLIENT_ERROR');
    sendErrorJson(res, status, code, String((err && err.message) || 'Client request failed'));
  }
}

/**
 * Creates and starts the loopback-only HTTP server for the Pineroot member client.
 *
 * @param {object} options
 * @param {object} options.session
 * @param {string} [options.host='127.0.0.1']
 * @param {number} [options.port=49740]
 * @param {string|null} [options.sessionToken=null]
 * @returns {Promise<{server: http.Server, host: string, port: number, sessionToken: string, url: string, launchUrl: string, close: () => Promise<void>}>}
 */
async function createLoopbackAppServer({
  session,
  host = '127.0.0.1',
  port = 49740,
  sessionToken = null
} = {}) {
  if (!isLoopbackHost(host)) {
    throw new LoopbackSecurityError(
      'ERR_NON_LOOPBACK_BIND_FORBIDDEN',
      'Member client web server may only bind to loopback (127.0.0.1 or ::1)'
    );
  }
  if (!session || typeof session !== 'object') {
    throw new LoopbackSecurityError('ERR_MISSING_SESSION', 'Member client session is required');
  }

  const resolvedToken =
    sessionToken === null || sessionToken === undefined
      ? crypto.randomBytes(32).toString('hex')
      : String(sessionToken);

  if (resolvedToken.length < 32) {
    throw new LoopbackSecurityError(
      'ERR_INVALID_SESSION_TOKEN',
      'Session token must be at least 32 characters'
    );
  }

  const normalizedHost = host.trim();
  const listenHost = normalizedHost === '[::1]' ? '::1' : normalizedHost;
  const hostBracketed =
    listenHost === '::1' ? '[::1]' : normalizedHost;

  const connections = new Set();

  const server = http.createServer(async (req, res) => {
    try {
      const hostHeader = extractHostFromHeader(req.headers.host);
      if (!isLoopbackHost(hostHeader)) {
        sendErrorJson(res, 403, 'FORBIDDEN_HOST', 'Loopback Host header required');
        return;
      }

      const parsedUrl = new URL(req.url || '/', `http://${hostBracketed}`);
      const pathname = parsedUrl.pathname;

      if (pathname === '/launch') {
        if (req.method !== 'GET') {
          sendErrorJson(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return;
        }
        const tokenParam = parsedUrl.searchParams.get('token');
        if (!timingSafeEqualStrings(tokenParam, resolvedToken)) {
          sendErrorJson(res, 401, 'UNAUTHORIZED', 'Invalid or missing launch token');
          return;
        }
        res.writeHead(302, {
          ...SECURITY_HEADERS,
          'Set-Cookie': `cw_session=${resolvedToken}; HttpOnly; SameSite=Strict; Path=/`,
          Location: '/'
        });
        res.end();
        return;
      }

      if (pathname in STATIC_ROUTES) {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendErrorJson(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
          return;
        }
        if (!isRequestAuthenticated(req, resolvedToken)) {
          if (pathname === '/') {
            sendHtml(res, 401, UNAUTHENTICATED_HTML);
          } else {
            sendErrorJson(res, 401, 'UNAUTHORIZED', 'Valid session authentication required');
          }
          return;
        }
        const asset = STATIC_ROUTES[pathname];
        const content = await fs.readFile(path.join(UI_DIR, asset.file));
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          'Content-Type': asset.contentType,
          'Content-Length': content.length
        });
        if (req.method === 'HEAD') {
          res.end();
        } else {
          res.end(content);
        }
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (!isRequestAuthenticated(req, resolvedToken)) {
          sendErrorJson(res, 401, 'UNAUTHORIZED', 'Valid session authentication required');
          return;
        }
        await handleApiRoute(req, res, pathname, parsedUrl, session);
        return;
      }

      sendErrorJson(res, 404, 'NOT_FOUND', 'Route not found');
    } catch (err) {
      if (!res.headersSent) {
        sendErrorJson(res, 500, 'INTERNAL_ERROR', String((err && err.message) || 'Internal error'));
      } else {
        res.end();
      }
    }
  });

  server.on('connection', (socket) => {
    connections.add(socket);
    socket.on('close', () => connections.delete(socket));
  });

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, listenHost);
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const url = `http://${hostBracketed}:${actualPort}/`;
  const launchUrl = `http://${hostBracketed}:${actualPort}/launch?token=${resolvedToken}`;

  return {
    server,
    host: normalizedHost,
    port: actualPort,
    sessionToken: resolvedToken,
    url,
    launchUrl,
    async close() {
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      for (const socket of connections) {
        socket.destroy();
      }
      connections.clear();
      if (!server.listening) return;
      await new Promise((resolve, reject) => {
        server.close((err) => {
          if (err && err.code !== 'ERR_SERVER_NOT_RUNNING') reject(err);
          else resolve();
        });
      });
    }
  };
}

module.exports = {
  createLoopbackAppServer,
  LoopbackSecurityError,
  isLoopbackHost
};
