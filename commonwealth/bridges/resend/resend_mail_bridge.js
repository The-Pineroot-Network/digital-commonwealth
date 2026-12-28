'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const { URL } = require('node:url');

const {
  generateEd25519Keypair,
  sealCorrespondenceEnvelope,
  signDomain,
  verifyDomain
} = require('../../packages/charter');
const { BridgePolicyError, BridgeVerificationError } = require('../errors');
const {
  MAIL_APP_ID,
  EXTERNAL_INDICATOR,
  EXTERNAL_MAIL_TOPIC
} = require('../../services/mail');

const DEFAULT_RESEND_API_BASE = 'https://api.resend.com';
const DEFAULT_MAIL_DOMAIN = 'pineroot.net';
const RESEND_BRIDGE_USER_AGENT = 'pineroot-mail-bridge/0.1.0';
const EXTERNAL_MAIL_CONTEXT = 'cw-external-mail-v1';
const MAIL_OUTBOUND_RELAY_DOMAIN = 'cw:mail-outbound-relay:v1';
const DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR = 20;
const MAX_SEEN_OUTBOUND_NONCES = 4096;

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function decodeSvixSecret(webhookSecret) {
  if (typeof webhookSecret !== 'string' || !webhookSecret.startsWith('whsec_')) {
    throw new BridgeVerificationError(
      'Resend Svix webhook secret must start with "whsec_"',
      'INVALID_WEBHOOK_SECRET'
    );
  }
  const b64Part = webhookSecret.slice('whsec_'.length).trim();
  if (!b64Part || b64Part.length % 4 === 1 || !BASE64_RE.test(b64Part)) {
    throw new BridgeVerificationError(
      'Malformed Resend Svix webhook secret',
      'INVALID_WEBHOOK_SECRET'
    );
  }
  const secretBuf = Buffer.from(b64Part, 'base64');
  if (secretBuf.length === 0) {
    throw new BridgeVerificationError(
      'Malformed Resend Svix webhook secret',
      'INVALID_WEBHOOK_SECRET'
    );
  }
  const canonicalB64 = secretBuf.toString('base64').replace(/=+$/, '');
  if (canonicalB64 !== b64Part.replace(/=+$/, '')) {
    throw new BridgeVerificationError(
      'Malformed Resend Svix webhook secret',
      'INVALID_WEBHOOK_SECRET'
    );
  }
  return secretBuf;
}

function getHeaderCaseInsensitive(headers, candidateNames) {
  if (!headers || typeof headers !== 'object') {
    return null;
  }
  const targets = candidateNames.map((n) => n.toLowerCase());

  if (typeof headers.get === 'function') {
    for (const target of targets) {
      const val = headers.get(target);
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.trim();
      }
    }
    return null;
  }

  for (const target of targets) {
    for (const [key, rawValue] of Object.entries(headers)) {
      if (key.toLowerCase() !== target || rawValue === undefined || rawValue === null) {
        continue;
      }
      const valueStr = Array.isArray(rawValue) ? rawValue.join(' ') : String(rawValue);
      if (valueStr.trim().length > 0) {
        return valueStr.trim();
      }
    }
  }
  return null;
}

function verifyResendWebhookSignature({
  rawBody,
  headers,
  webhookSecret,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300
}) {
  if (typeof rawBody !== 'string' && !Buffer.isBuffer(rawBody)) {
    throw new BridgeVerificationError(
      'Webhook signature check requires raw unparsed body bytes',
      'WEBHOOK_RAW_BODY_REQUIRED'
    );
  }

  const svixId = getHeaderCaseInsensitive(headers, ['svix-id', 'webhook-id']);
  const svixTimestamp = getHeaderCaseInsensitive(headers, ['svix-timestamp', 'webhook-timestamp']);
  const svixSignature = getHeaderCaseInsensitive(headers, ['svix-signature', 'webhook-signature']);

  if (!svixId || !svixTimestamp || !svixSignature) {
    throw new BridgeVerificationError(
      'Missing required Resend Svix webhook headers',
      'WEBHOOK_HEADERS_MISSING'
    );
  }

  if (!/^\d+$/.test(svixTimestamp)) {
    throw new BridgeVerificationError(
      'Resend Svix webhook timestamp is invalid or expired',
      'WEBHOOK_TIMESTAMP_EXPIRED'
    );
  }

  const ts = Number.parseInt(svixTimestamp, 10);
  if (!Number.isSafeInteger(ts) || Math.abs(nowSeconds - ts) > toleranceSeconds) {
    throw new BridgeVerificationError(
      'Resend Svix webhook timestamp is invalid or expired',
      'WEBHOOK_TIMESTAMP_EXPIRED'
    );
  }

  const secretBuf = decodeSvixSecret(webhookSecret);
  const rawBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const signedContent = Buffer.concat([
    Buffer.from(`${svixId}.${svixTimestamp}.`, 'utf8'),
    rawBuf
  ]);
  const expectedSigBuf = crypto.createHmac('sha256', secretBuf).update(signedContent).digest();

  let matched = false;
  const tokens = svixSignature.trim().split(/\s+/);
  for (const token of tokens) {
    if (!token.startsWith('v1,')) {
      continue;
    }
    const sigB64 = token.slice(3);
    if (!sigB64 || !BASE64_RE.test(sigB64)) {
      continue;
    }
    const candidateBuf = Buffer.from(sigB64, 'base64');
    if (candidateBuf.length === expectedSigBuf.length && crypto.timingSafeEqual(candidateBuf, expectedSigBuf)) {
      matched = true;
      break;
    }
  }

  if (!matched) {
    throw new BridgeVerificationError(
      'Invalid Resend Svix webhook signature',
      'WEBHOOK_SIGNATURE_INVALID'
    );
  }

  let event;
  try {
    event = JSON.parse(rawBuf.toString('utf8'));
  } catch {
    throw new BridgeVerificationError(
      'Invalid JSON in Resend webhook payload',
      'WEBHOOK_INVALID_JSON'
    );
  }

  return {
    svixId,
    svixTimestamp: ts,
    event
  };
}

function signResendWebhookPayload({
  rawBody,
  webhookSecret,
  svixId = `msg_${crypto.randomBytes(12).toString('hex')}`,
  timestampSeconds = Math.floor(Date.now() / 1000)
}) {
  if (typeof rawBody !== 'string' && !Buffer.isBuffer(rawBody)) {
    throw new BridgeVerificationError(
      'Webhook payload signing requires raw string or Buffer body',
      'WEBHOOK_RAW_BODY_REQUIRED'
    );
  }
  const secretBuf = decodeSvixSecret(webhookSecret);
  const rawBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const tsStr = String(timestampSeconds);
  const signedContent = Buffer.concat([
    Buffer.from(`${svixId}.${tsStr}.`, 'utf8'),
    rawBuf
  ]);
  const sigB64 = crypto.createHmac('sha256', secretBuf).update(signedContent).digest('base64');

  return {
    'svix-id': svixId,
    'svix-timestamp': tsStr,
    'svix-signature': `v1,${sigB64}`
  };
}

function extractEmailAddress(raw) {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  const angleMatch = trimmed.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : trimmed).trim().toLowerCase();
  const atIdx = candidate.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === candidate.length - 1 || /\s/.test(candidate)) {
    return '';
  }
  return candidate;
}

function normalizeMemberHandle(labelOrId) {
  return String(labelOrId || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9._-]/g, '');
}

function resolveCharterRecipients({ charterLedger, rawAddresses, domain = DEFAULT_MAIL_DOMAIN }) {
  if (!charterLedger || typeof charterLedger.snapshot !== 'function') {
    throw new BridgePolicyError('charterLedger with snapshot() is required', 'INVALID_CHARTER_LEDGER');
  }
  const targetDomain = String(domain || DEFAULT_MAIL_DOMAIN).trim().toLowerCase();
  const snap = charterLedger.snapshot();
  const activeMembers = Object.values((snap && snap.members) || {}).filter((m) => m && m.active === true);

  const seenMemberIds = new Set();
  const recipients = [];
  const addressList = Array.isArray(rawAddresses) ? rawAddresses : [];

  for (const raw of addressList) {
    const addr = extractEmailAddress(raw);
    if (!addr) {
      continue;
    }
    const atIdx = addr.lastIndexOf('@');
    const localPart = addr.slice(0, atIdx);
    const addrDomain = addr.slice(atIdx + 1);
    if (addrDomain !== targetDomain) {
      continue;
    }

    const plusIdx = localPart.indexOf('+');
    const baseLocal = (plusIdx >= 0 ? localPart.slice(0, plusIdx) : localPart).trim().toLowerCase();
    if (!baseLocal) {
      continue;
    }

    const matches = activeMembers.filter((m) => {
      const idLower = String(m.memberId || '').toLowerCase();
      const labelNorm = normalizeMemberHandle(m.label);
      const labelLower = String(m.label || '').trim().toLowerCase();
      return idLower === baseLocal || labelNorm === baseLocal || labelLower === baseLocal;
    });

    if (matches.length > 1) {
      throw new BridgePolicyError(
        `Ambiguous recipient handle "${baseLocal}@${targetDomain}"`,
        'AMBIGUOUS_RECIPIENT_HANDLE'
      );
    }
    if (matches.length === 1) {
      const member = matches[0];
      if (!seenMemberIds.has(member.memberId)) {
        seenMemberIds.add(member.memberId);
        recipients.push({
          memberId: member.memberId,
          label: member.label,
          ed25519Pub: member.ed25519Pub,
          x25519Pub: member.x25519Pub,
          matchedAddress: addr
        });
      }
    }
  }

  return recipients;
}

function decodeHtmlEntities(text) {
  return String(text)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripHtmlToText(html) {
  if (typeof html !== 'string' || html.length === 0) {
    return '';
  }
  const blockTags = new Set(['br', 'p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
  const out = [];
  let i = 0;
  let skipUntilTag = null;

  while (i < html.length) {
    if (html[i] === '<') {
      const closeIdx = html.indexOf('>', i + 1);
      if (closeIdx === -1) {
        if (!skipUntilTag) {
          out.push(html.slice(i));
        }
        break;
      }
      const rawTag = html.slice(i + 1, closeIdx).trim();
      const lowerTag = rawTag.toLowerCase();
      const isClosing = lowerTag.startsWith('/');
      const namePart = (isClosing ? lowerTag.slice(1) : lowerTag).split(/[\s/]/, 1)[0];

      if (skipUntilTag) {
        if (isClosing && namePart === skipUntilTag) {
          skipUntilTag = null;
        }
      } else if (!isClosing && (namePart === 'script' || namePart === 'style')) {
        if (!rawTag.endsWith('/')) {
          skipUntilTag = namePart;
        }
      } else if (blockTags.has(namePart)) {
        out.push('\n');
      }
      i = closeIdx + 1;
      continue;
    }

    if (!skipUntilTag) {
      out.push(html[i]);
    }
    i += 1;
  }

  return decodeHtmlEntities(out.join(''))
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .trim();
}

function sanitizeHeaderDisplayName(name) {
  return String(name || '')
    .replace(/[\r\n\0-\x1f\x7f<>"]/g, ' ')
    .trim();
}

function extractHeaderValue(headers, targetName) {
  if (!headers) {
    return null;
  }
  const target = targetName.toLowerCase();
  if (Array.isArray(headers)) {
    for (const entry of headers) {
      if (entry && typeof entry.name === 'string' && entry.name.toLowerCase() === target && entry.value != null) {
        const value = String(entry.value).trim();
        if (value.length > 0) {
          return value;
        }
      }
    }
    return null;
  }
  if (typeof headers === 'object') {
    for (const [key, rawValue] of Object.entries(headers)) {
      if (key.toLowerCase() === target && rawValue != null) {
        const value = String(rawValue).trim();
        if (value.length > 0) {
          return value;
        }
      }
    }
  }
  return null;
}

function createSignedOutboundRelayRequest({
  identity,
  domain = DEFAULT_MAIL_DOMAIN,
  envelope,
  fromDisplayName = null,
  replyTo = null,
  now = Math.floor(Date.now() / 1000)
}) {
  if (!identity || typeof identity !== 'object' || !identity.id || !identity.ed25519SeedHex) {
    throw new BridgePolicyError('identity with id and ed25519SeedHex is required', 'INVALID_IDENTITY');
  }
  if (!envelope || typeof envelope !== 'object') {
    throw new BridgePolicyError('envelope object is required', 'INVALID_PREPARED_ENVELOPE');
  }
  const normalizedDomain = String(domain || DEFAULT_MAIL_DOMAIN).trim().toLowerCase();
  const payload = {
    memberId: identity.id,
    fromHandle: normalizeMemberHandle(identity.label),
    fromDisplayName: fromDisplayName || null,
    domain: normalizedDomain,
    envelopeId: envelope.envelopeId,
    toExternalAddress: envelope.toExternalAddress,
    subject: String(envelope.subject || ''),
    body: String(envelope.body || ''),
    replyTo: replyTo || envelope.replyTo || null,
    inReplyTo: envelope.inReplyTo || null,
    acknowledgeUnencryptedGateway: Boolean(
      envelope.confidentialityIndicator === EXTERNAL_INDICATOR &&
      envelope.queuedForTier3Gateway === true
    ),
    requestedAt: now,
    nonce: crypto.randomBytes(16).toString('hex')
  };
  const signature = signDomain(MAIL_OUTBOUND_RELAY_DOMAIN, payload, identity.ed25519SeedHex);
  return {
    ...payload,
    signature
  };
}

async function sendOutboundRelayRequest({
  relayUrl,
  signedRequest,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000
}) {
  if (typeof fetchImpl !== 'function') {
    throw new BridgePolicyError('fetch implementation is required', 'MISSING_FETCH_IMPL');
  }
  if (!relayUrl || typeof relayUrl !== 'string') {
    throw new BridgePolicyError('relayUrl is required', 'INVALID_RELAY_URL');
  }
  if (!signedRequest || typeof signedRequest !== 'object') {
    throw new BridgePolicyError('signedRequest object is required', 'INVALID_OUTBOUND_REQUEST');
  }

  const parsedUrl = new URL(relayUrl);
  if (!parsedUrl.pathname || parsedUrl.pathname === '/') {
    parsedUrl.pathname = '/v1/outbound';
  }
  const targetUrl = parsedUrl.toString();

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  if (controller && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }

  let resp;
  try {
    resp = await fetchImpl(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': RESEND_BRIDGE_USER_AGENT
      },
      body: JSON.stringify(signedRequest),
      ...(controller ? { signal: controller.signal } : {})
    });
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }

  const data = await resp.json().catch(() => null);
  if (!resp.ok) {
    const errCode =
      data && typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error.trim()
        : `HTTP_${resp.status}`;
    const errMessage =
      data && typeof data.message === 'string' && data.message.trim().length > 0
        ? data.message.trim()
        : `Outbound relay request failed (${errCode}, HTTP ${resp.status})`;

    if (
      resp.status === 400 ||
      resp.status === 401 ||
      resp.status === 502 ||
      errCode === 'RESEND_API_ERROR' ||
      errCode === 'MEMBER_NOT_ACTIVE' ||
      errCode.startsWith('OUTBOUND_SIGNATURE') ||
      errCode.startsWith('OUTBOUND_TIMESTAMP') ||
      errCode.startsWith('OUTBOUND_REPLAY')
    ) {
      throw new BridgeVerificationError(errMessage, errCode, { status: resp.status });
    }
    throw new BridgePolicyError(errMessage, errCode, { status: resp.status });
  }

  return {
    resendEmailId: data.resendEmailId,
    envelopeId: data.envelopeId,
    from: data.from,
    to: data.to,
    confidentialityIndicator: data.confidentialityIndicator
  };
}

class ResendMailBridge {
  constructor({
    meshNode,
    charterLedger,
    bridgeIdentity = null,
    domain = DEFAULT_MAIL_DOMAIN,
    apiBaseUrl = DEFAULT_RESEND_API_BASE,
    receivingApiKey = null,
    sendApiKey = null,
    webhookSecret = null,
    operatorMirrors = [],
    fetchImpl = globalThis.fetch,
    feedAlias = 'mail-gateway-outbox',
    maxSeenIds = 2048,
    enableOutboundRelay = false,
    outboundRateLimitPerHour = DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR
  } = {}) {
    if (!meshNode || typeof meshNode.openLocalFeed !== 'function') {
      throw new BridgePolicyError('meshNode with openLocalFeed() is required', 'INVALID_MESH_NODE');
    }
    if (!charterLedger || typeof charterLedger.snapshot !== 'function') {
      throw new BridgePolicyError('charterLedger with snapshot() is required', 'INVALID_CHARTER_LEDGER');
    }

    this.meshNode = meshNode;
    this.charterLedger = charterLedger;

    if (bridgeIdentity) {
      this.bridgeIdentity = { ...bridgeIdentity };
    } else {
      const kp = generateEd25519Keypair();
      this.bridgeIdentity = {
        id: 'bridge:pineroot-mail',
        ed25519SeedHex: kp.seedHex,
        ed25519Pub: kp.publicKeyHex
      };
    }

    this.domain = String(domain || DEFAULT_MAIL_DOMAIN).trim().toLowerCase();
    this.apiBaseUrl = String(apiBaseUrl || DEFAULT_RESEND_API_BASE).replace(/\/+$/, '');
    this.receivingApiKey = receivingApiKey || null;
    this.sendApiKey = sendApiKey || null;
    this.webhookSecret = webhookSecret || null;
    this.operatorMirrors = Array.isArray(operatorMirrors) ? operatorMirrors : [];
    this.fetchImpl = fetchImpl;
    this.feedAlias = String(feedAlias || 'mail-gateway-outbox');
    this.maxSeenIds = Number.isInteger(maxSeenIds) && maxSeenIds > 0 ? maxSeenIds : 2048;
    this.enableOutboundRelay = Boolean(enableOutboundRelay);
    const parsedRateLimit = Number(outboundRateLimitPerHour);
    this.outboundRateLimitPerHour =
      Number.isInteger(parsedRateLimit) && parsedRateLimit > 0
        ? parsedRateLimit
        : DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR;

    this._outboxCore = null;
    this.gatewayFeedKeyHex = null;
    this._seenSvixIds = new Set();
    this._seenEmailIds = new Set();
    this._seenOutboundNonces = new Set();
    this._outboundTimestampsByMember = new Map();
  }

  _recordSeenId(set, id) {
    if (!id) {
      return;
    }
    if (set.has(id)) {
      return;
    }
    set.add(id);
    while (set.size > this.maxSeenIds) {
      const oldest = set.values().next().value;
      set.delete(oldest);
    }
  }

  async start() {
    if (!this.meshNode.started) {
      await this.meshNode.start();
    }
    this._outboxCore = await this.meshNode.openLocalFeed(this.feedAlias, { valueEncoding: 'json' });
    this.gatewayFeedKeyHex = this._outboxCore.key.toString('hex');
    return {
      domain: this.domain,
      gatewayFeedKeyHex: this.gatewayFeedKeyHex,
      gatewayEd25519Pub: this.bridgeIdentity.ed25519Pub
    };
  }

  async fetchReceivedEmailById(emailId) {
    if (!this.receivingApiKey) {
      throw new BridgePolicyError('Missing Resend receiving API key', 'MISSING_RESEND_API_KEY');
    }
    if (typeof emailId !== 'string' || emailId.trim().length === 0) {
      throw new BridgeVerificationError('emailId must be a non-empty string', 'INVALID_EMAIL_ID');
    }
    if (typeof this.fetchImpl !== 'function') {
      throw new BridgePolicyError('fetch implementation is required', 'MISSING_FETCH_IMPL');
    }

    const url = `${this.apiBaseUrl}/emails/receiving/${encodeURIComponent(emailId.trim())}`;
    const resp = await this.fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.receivingApiKey}`,
        'User-Agent': RESEND_BRIDGE_USER_AGENT,
        Accept: 'application/json'
      }
    });

    if (!resp.ok) {
      throw new BridgeVerificationError(
        `Resend receiving API error (HTTP ${resp.status})`,
        'RESEND_API_ERROR',
        { status: resp.status }
      );
    }

    return resp.json();
  }

  async handleWebhookPayload(rawBody, headers, { nowSeconds } = {}) {
    if (!this.webhookSecret) {
      throw new BridgeVerificationError('Missing Resend webhook secret', 'INVALID_WEBHOOK_SECRET');
    }
    const { svixId, event } = verifyResendWebhookSignature({
      rawBody,
      headers,
      webhookSecret: this.webhookSecret,
      nowSeconds
    });

    if (!event || event.type !== 'email.received') {
      return {
        handled: false,
        reason: 'ignored_event_type',
        eventType: event && event.type ? event.type : null
      };
    }

    const emailId = event.data && event.data.email_id ? String(event.data.email_id).trim() : '';
    if (!emailId) {
      throw new BridgeVerificationError(
        'Resend email.received event missing data.email_id',
        'WEBHOOK_MISSING_EMAIL_ID'
      );
    }

    if (this._seenSvixIds.has(svixId) || this._seenEmailIds.has(emailId)) {
      return {
        handled: true,
        duplicate: true,
        emailId
      };
    }

    if (!this._outboxCore) {
      await this.start();
    }

    const email = await this.fetchReceivedEmailById(emailId);
    const rawAddresses = [
      ...(Array.isArray(email.to) ? email.to : []),
      ...(Array.isArray(email.received_for) ? email.received_for : []),
      ...(Array.isArray(email.cc) ? email.cc : [])
    ];
    const recipients = resolveCharterRecipients({
      charterLedger: this.charterLedger,
      rawAddresses,
      domain: this.domain
    });

    const plainBody =
      typeof email.text === 'string' && email.text.length > 0
        ? email.text
        : stripHtmlToText(email.html || '');
    const inReplyTo =
      extractHeaderValue(email.headers, 'in-reply-to') ||
      (email.in_reply_to ? String(email.in_reply_to).trim() : null);

    const parsedCreatedMs = email.created_at ? Date.parse(email.created_at) : NaN;
    const sentAtMs = Number.isFinite(parsedCreatedMs) ? parsedCreatedMs : Date.now();
    const sentAt = Math.floor(sentAtMs / 1000);

    const deliveries = [];
    for (const recipient of recipients) {
      const commBody = {
        appId: MAIL_APP_ID,
        topic: EXTERNAL_MAIL_TOPIC,
        payload: {
          messageId: `ext-${email.id}-${recipient.memberId}`,
          threadId: inReplyTo || email.message_id || `ext-${email.id}`,
          externalFrom: String(email.from || ''),
          externalTo: Array.isArray(email.to) ? email.to.map(String) : [],
          externalReplyTo: Array.isArray(email.reply_to) ? email.reply_to.map(String) : [],
          rfcMessageId: email.message_id || null,
          inReplyTo,
          subject: String(email.subject || ''),
          body: plainBody,
          authentication: email.authentication || null,
          sentAtMs,
          confidentialityIndicator: EXTERNAL_INDICATOR
        },
        sentAt
      };

      const sealedEnvelope = sealCorrespondenceEnvelope({
        sender: this.bridgeIdentity,
        recipientPublic: {
          id: recipient.memberId,
          x25519Pub: recipient.x25519Pub
        },
        plaintext: commBody,
        context: EXTERNAL_MAIL_CONTEXT
      });

      const seq = this._outboxCore.length;
      await this._outboxCore.append(sealedEnvelope);
      deliveries.push({
        memberId: recipient.memberId,
        seq
      });
    }

    if (deliveries.length > 0) {
      const targetBlocks = deliveries[deliveries.length - 1].seq + 1;
      for (const mirror of this.operatorMirrors) {
        const operatorMesh = mirror && mirror._meshNode ? mirror._meshNode : mirror;
        if (!operatorMesh || typeof operatorMesh.registerBlindMirror !== 'function') {
          continue;
        }
        const mirrorCore = await operatorMesh.registerBlindMirror(this.gatewayFeedKeyHex);
        await operatorMesh.waitForFeedLength(mirrorCore, targetBlocks);
      }
    }

    this._recordSeenId(this._seenSvixIds, svixId);
    this._recordSeenId(this._seenEmailIds, emailId);

    return {
      handled: true,
      duplicate: false,
      emailId,
      deliveredCount: deliveries.length,
      gatewayFeedKeyHex: this.gatewayFeedKeyHex,
      deliveries
    };
  }

  async sendOutboundEnvelope({ preparedEnvelope, fromHandle, fromDisplayName = null, replyTo = null }) {
    const apiKey = this.sendApiKey || this.receivingApiKey;
    if (!apiKey) {
      throw new BridgePolicyError('Missing Resend send API key', 'MISSING_RESEND_API_KEY');
    }
    if (
      !preparedEnvelope ||
      typeof preparedEnvelope !== 'object' ||
      preparedEnvelope.confidentialityIndicator !== EXTERNAL_INDICATOR ||
      preparedEnvelope.queuedForTier3Gateway !== true ||
      typeof preparedEnvelope.toExternalAddress !== 'string' ||
      !preparedEnvelope.toExternalAddress.includes('@')
    ) {
      throw new BridgePolicyError(
        'Invalid prepared external gateway envelope',
        'INVALID_PREPARED_ENVELOPE'
      );
    }

    const recipientAddr = extractEmailAddress(preparedEnvelope.toExternalAddress);
    const atIdx = recipientAddr.lastIndexOf('@');
    const recipientDomain = atIdx >= 0 ? recipientAddr.slice(atIdx + 1) : '';
    if (!recipientAddr || !recipientDomain) {
      throw new BridgePolicyError(
        'Invalid recipient address on prepared external gateway envelope',
        'INVALID_PREPARED_ENVELOPE'
      );
    }
    if (recipientDomain === this.domain) {
      throw new BridgePolicyError(
        'Internal commonwealth recipients must use peer-to-peer [INTERNAL-E2EE] mail, never external SMTP',
        'INTERNAL_DOMAIN_EXTERNAL_SEND_FORBIDDEN'
      );
    }

    const cleanHandle = normalizeMemberHandle(fromHandle);
    if (!cleanHandle) {
      throw new BridgePolicyError('fromHandle must be a non-empty valid handle', 'INVALID_FROM_HANDLE');
    }
    const fromAddress = `${cleanHandle}@${this.domain}`;
    const cleanDisplay = fromDisplayName ? sanitizeHeaderDisplayName(fromDisplayName) : '';
    const fromHeader = cleanDisplay ? `${cleanDisplay} <${fromAddress}>` : fromAddress;

    const effectiveReplyTo = replyTo || preparedEnvelope.replyTo || null;
    const payload = {
      from: fromHeader,
      to: [preparedEnvelope.toExternalAddress],
      subject: String(preparedEnvelope.subject || ''),
      text: String(preparedEnvelope.body || ''),
      ...(effectiveReplyTo ? { reply_to: [String(effectiveReplyTo).trim()] } : {}),
      ...(preparedEnvelope.inReplyTo
        ? { headers: { 'In-Reply-To': String(preparedEnvelope.inReplyTo).trim() } }
        : {})
    };

    if (typeof this.fetchImpl !== 'function') {
      throw new BridgePolicyError('fetch implementation is required', 'MISSING_FETCH_IMPL');
    }

    const resp = await this.fetchImpl(`${this.apiBaseUrl}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': RESEND_BRIDGE_USER_AGENT,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Idempotency-Key': `pineroot-mail/${preparedEnvelope.envelopeId}`
      },
      body: JSON.stringify(payload)
    });

    if (!resp.ok) {
      throw new BridgeVerificationError(
        `Resend send API error (HTTP ${resp.status})`,
        'RESEND_API_ERROR',
        { status: resp.status }
      );
    }

    const respJson = await resp.json();
    return {
      resendEmailId: respJson.id,
      envelopeId: preparedEnvelope.envelopeId,
      from: fromHeader,
      to: preparedEnvelope.toExternalAddress,
      confidentialityIndicator: EXTERNAL_INDICATOR
    };
  }

  async handleAuthenticatedOutboundRelay(
    signedRequest,
    { nowSeconds = Math.floor(Date.now() / 1000), toleranceSeconds = 300 } = {}
  ) {
    if (this.enableOutboundRelay !== true) {
      throw new BridgePolicyError(
        'Outbound mail relay is disabled on this bridge',
        'OUTBOUND_RELAY_DISABLED'
      );
    }
    if (!signedRequest || typeof signedRequest !== 'object' || Array.isArray(signedRequest)) {
      throw new BridgeVerificationError(
        'Outbound relay request must be a JSON object',
        'INVALID_OUTBOUND_REQUEST'
      );
    }

    const requestedAt = signedRequest.requestedAt;
    if (
      typeof requestedAt !== 'number' ||
      !Number.isSafeInteger(requestedAt) ||
      Math.abs(nowSeconds - requestedAt) > toleranceSeconds
    ) {
      throw new BridgeVerificationError(
        'Outbound relay request timestamp is invalid or expired',
        'OUTBOUND_TIMESTAMP_EXPIRED'
      );
    }

    const nonce = typeof signedRequest.nonce === 'string' ? signedRequest.nonce.trim() : '';
    if (!nonce || this._seenOutboundNonces.has(nonce)) {
      throw new BridgeVerificationError(
        'Outbound relay request nonce is missing or replayed',
        'OUTBOUND_REPLAY_DETECTED'
      );
    }

    const reqDomain =
      typeof signedRequest.domain === 'string' ? signedRequest.domain.trim().toLowerCase() : '';
    if (!reqDomain || reqDomain !== this.domain) {
      throw new BridgePolicyError(
        `Outbound relay domain "${reqDomain}" does not match bridge domain "${this.domain}"`,
        'OUTBOUND_DOMAIN_MISMATCH'
      );
    }

    const memberId = typeof signedRequest.memberId === 'string' ? signedRequest.memberId.trim() : '';
    const snap = this.charterLedger.snapshot();
    const member = memberId && snap && snap.members ? snap.members[memberId] : null;
    if (!member || member.active !== true) {
      throw new BridgeVerificationError(
        'Member is not active in the charter ledger',
        'MEMBER_NOT_ACTIVE'
      );
    }

    const { signature, ...payloadWithoutSignature } = signedRequest;
    if (
      typeof signature !== 'string' ||
      !verifyDomain(MAIL_OUTBOUND_RELAY_DOMAIN, payloadWithoutSignature, signature, member.ed25519Pub)
    ) {
      throw new BridgeVerificationError(
        'Invalid outbound relay request signature',
        'OUTBOUND_SIGNATURE_INVALID'
      );
    }

    const expectedHandle = normalizeMemberHandle(member.label);
    const requestedHandle = normalizeMemberHandle(signedRequest.fromHandle);
    if (!expectedHandle || requestedHandle !== expectedHandle) {
      throw new BridgePolicyError(
        'fromHandle does not match active member handle',
        'FROM_HANDLE_MISMATCH'
      );
    }

    if (signedRequest.acknowledgeUnencryptedGateway !== true) {
      throw new BridgePolicyError(
        'Explicit external unencrypted gateway consent is required',
        'EXTERNAL_CONSENT_REQUIRED'
      );
    }

    const windowStart = nowSeconds - 3600;
    const existingTimestamps = this._outboundTimestampsByMember.get(memberId) || [];
    const recentTimestamps = existingTimestamps.filter((ts) => ts > windowStart);
    if (recentTimestamps.length >= this.outboundRateLimitPerHour) {
      this._outboundTimestampsByMember.set(memberId, recentTimestamps);
      throw new BridgePolicyError(
        `Outbound rate limit of ${this.outboundRateLimitPerHour} messages per hour exceeded`,
        'OUTBOUND_RATE_LIMIT_EXCEEDED'
      );
    }

    this._seenOutboundNonces.add(nonce);
    while (this._seenOutboundNonces.size > MAX_SEEN_OUTBOUND_NONCES) {
      const oldest = this._seenOutboundNonces.values().next().value;
      this._seenOutboundNonces.delete(oldest);
    }

    recentTimestamps.push(nowSeconds);
    this._outboundTimestampsByMember.set(memberId, recentTimestamps);

    const preparedEnvelope = {
      envelopeId:
        typeof signedRequest.envelopeId === 'string' && signedRequest.envelopeId.trim().length > 0
          ? signedRequest.envelopeId.trim()
          : `env-${crypto.randomBytes(12).toString('hex')}`,
      toExternalAddress: signedRequest.toExternalAddress,
      subject: String(signedRequest.subject || ''),
      body: String(signedRequest.body || ''),
      replyTo: signedRequest.replyTo || null,
      inReplyTo: signedRequest.inReplyTo || null,
      confidentialityIndicator: EXTERNAL_INDICATOR,
      queuedForTier3Gateway: true
    };

    return this.sendOutboundEnvelope({
      preparedEnvelope,
      fromHandle: expectedHandle,
      fromDisplayName: signedRequest.fromDisplayName || null,
      replyTo: signedRequest.replyTo || null
    });
  }

  async startWebhookServer({
    host = '127.0.0.1',
    port = 0,
    webhookPath = '/webhooks/resend',
    outboundPath = '/v1/outbound',
    enableOutboundRelay = this.enableOutboundRelay,
    maxBodyBytes = 262144
  } = {}) {
    const sendJson = (res, statusCode, bodyObj) => {
      if (res.writableEnded) {
        return;
      }
      const encoded = JSON.stringify(bodyObj);
      res.writeHead(statusCode, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(encoded)
      });
      res.end(encoded);
    };

    const readRequestBody = (req, res, onComplete) => {
      const chunks = [];
      let totalBytes = 0;
      let aborted = false;

      req.on('data', (chunk) => {
        if (aborted) {
          return;
        }
        totalBytes += chunk.length;
        if (totalBytes > maxBodyBytes) {
          aborted = true;
          sendJson(res, 413, { ok: false, error: 'PAYLOAD_TOO_LARGE' });
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });

      req.on('end', () => {
        if (aborted) {
          return;
        }
        onComplete(Buffer.concat(chunks));
      });

      req.on('error', () => {
        if (!aborted) {
          sendJson(res, 400, { ok: false, error: 'REQUEST_STREAM_ERROR' });
        }
      });
    };

    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      if (req.method === 'GET' && reqUrl.pathname === '/healthz') {
        sendJson(res, 200, {
          ok: true,
          domain: this.domain,
          gatewayFeedKeyHex: this.gatewayFeedKeyHex,
          gatewayEd25519Pub: this.bridgeIdentity.ed25519Pub,
          outboundRelayEnabled: Boolean(enableOutboundRelay),
          outboundPath: enableOutboundRelay ? outboundPath : null
        });
        return;
      }

      if (req.method === 'POST' && reqUrl.pathname === webhookPath) {
        readRequestBody(req, res, async (rawBuf) => {
          try {
            const result = await this.handleWebhookPayload(rawBuf, req.headers);
            sendJson(res, 200, { ok: true, ...result });
          } catch (err) {
            if (err instanceof BridgeVerificationError) {
              const status =
                err.code === 'WEBHOOK_INVALID_JSON'
                  ? 400
                  : err.code === 'RESEND_API_ERROR'
                    ? 502
                    : 401;
              sendJson(res, status, { ok: false, error: err.code });
              return;
            }
            if (err instanceof BridgePolicyError) {
              sendJson(res, 422, { ok: false, error: err.code });
              return;
            }
            sendJson(res, 500, { ok: false, error: 'INTERNAL_BRIDGE_ERROR' });
          }
        });
        return;
      }

      if (enableOutboundRelay && req.method === 'POST' && reqUrl.pathname === outboundPath) {
        readRequestBody(req, res, async (rawBuf) => {
          let parsed;
          try {
            parsed = JSON.parse(rawBuf.toString('utf8'));
          } catch {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_JSON',
              message: 'Invalid JSON request body'
            });
            return;
          }
          try {
            const result = await this.handleAuthenticatedOutboundRelay(parsed);
            sendJson(res, 200, { ok: true, ...result });
          } catch (err) {
            if (err instanceof BridgePolicyError) {
              let status = 422;
              if (err.code === 'OUTBOUND_RATE_LIMIT_EXCEEDED') {
                status = 429;
              } else if (
                err.code === 'FROM_HANDLE_MISMATCH' ||
                err.code === 'OUTBOUND_RELAY_DISABLED'
              ) {
                status = 403;
              }
              sendJson(res, status, { ok: false, error: err.code, message: err.message });
              return;
            }
            if (err instanceof BridgeVerificationError) {
              const status = err.code === 'RESEND_API_ERROR' ? 502 : 401;
              sendJson(res, status, { ok: false, error: err.code, message: err.message });
              return;
            }
            sendJson(res, 500, { ok: false, error: 'INTERNAL_BRIDGE_ERROR' });
          }
        });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    });

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    const address = server.address();
    const boundPort = typeof address === 'object' && address ? address.port : port;

    return {
      host,
      port: boundPort,
      url: `http://${host}:${boundPort}${webhookPath}`,
      outboundUrl: enableOutboundRelay ? `http://${host}:${boundPort}${outboundPath}` : null,
      close: () =>
        new Promise((resolve, reject) => {
          server.close((err) => (err ? reject(err) : resolve()));
        })
    };
  }
}

module.exports = {
  DEFAULT_RESEND_API_BASE,
  DEFAULT_MAIL_DOMAIN,
  RESEND_BRIDGE_USER_AGENT,
  EXTERNAL_MAIL_CONTEXT,
  MAIL_OUTBOUND_RELAY_DOMAIN,
  DEFAULT_OUTBOUND_RATE_LIMIT_PER_HOUR,
  decodeSvixSecret,
  verifyResendWebhookSignature,
  signResendWebhookPayload,
  extractEmailAddress,
  normalizeMemberHandle,
  resolveCharterRecipients,
  stripHtmlToText,
  createSignedOutboundRelayRequest,
  sendOutboundRelayRequest,
  ResendMailBridge
};
