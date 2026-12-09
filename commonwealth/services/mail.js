'use strict';

const crypto = require('node:crypto');
const { CommonwealthSDKError } = require('../packages/sdk/errors');

const MAIL_APP_ID = 'cw_mail';
const REQUIRED_MAIL_SCOPES = Object.freeze([
  'storage:read:cw_mail',
  'storage:write:cw_mail',
  'communications:send',
  'communications:receive',
  'federation:sync',
  'event:emit'
]);

const INTERNAL_INDICATOR = '[INTERNAL-E2EE]';
const EXTERNAL_INDICATOR = '[EXTERNAL-UNENCRYPTED-GATEWAY]';
const EXTERNAL_GATEWAY_SCOPE = 'communications:external_gateway';
const EXTERNAL_MAIL_TOPIC = 'mail-external';

class SilentDowngradeError extends Error {
  constructor(codeOrMessage, details = null) {
    super(codeOrMessage);
    this.name = 'SilentDowngradeError';
    this.code = codeOrMessage;
    if (details !== null && details !== undefined) {
      this.details = details;
    }
  }
}

class ExternalGatewayConsentError extends Error {
  constructor(codeOrMessage, details = null) {
    super(codeOrMessage);
    this.name = 'ExternalGatewayConsentError';
    this.code = codeOrMessage;
    if (details !== null && details !== undefined) {
      this.details = details;
    }
  }
}

function assertMailContext(appContext) {
  if (
    !appContext ||
    typeof appContext !== 'object' ||
    appContext.appId !== MAIL_APP_ID ||
    !appContext.authorization ||
    !appContext.storage ||
    !appContext.communications ||
    !appContext.federation ||
    !appContext.event
  ) {
    throw new CommonwealthSDKError(
      `MailService requires a valid AppContext for "${MAIL_APP_ID}"`,
      'ERR_INVALID_REQUEST'
    );
  }
}

class MailService {
  constructor(appContext) {
    assertMailContext(appContext);
    this.ctx = appContext;
  }

  async sendInternalMail({
    toMemberId,
    subject,
    body,
    threadId = null,
    allowPlaintextFallback = false,
    operatorMirror = null
  }) {
    if (allowPlaintextFallback === true) {
      throw new SilentDowngradeError('SILENT_DOWNGRADE_FORBIDDEN: plaintext fallback is prohibited for internal mail');
    }
    if (typeof toMemberId !== 'string' || toMemberId.trim().length === 0) {
      throw new CommonwealthSDKError('toMemberId must be a non-empty string', 'ERR_INVALID_REQUEST');
    }
    const cleanRecipient = toMemberId.trim();
    if (cleanRecipient.includes('@')) {
      throw new SilentDowngradeError(
        'SILENT_DOWNGRADE_FORBIDDEN: internal mail cannot address an external SMTP address'
      );
    }

    const messageId = crypto.randomUUID();
    const resolvedThreadId = threadId && String(threadId).trim().length > 0 ? String(threadId).trim() : messageId;
    const sentAtMs = Date.now();
    const payload = {
      messageId,
      threadId: resolvedThreadId,
      subject: String(subject || ''),
      body: String(body || ''),
      sentAtMs,
      confidentialityIndicator: INTERNAL_INDICATOR
    };

    const comm = await this.ctx.communications.sendEncrypted({
      recipientMemberId: cleanRecipient,
      topic: 'mail',
      payload,
      context: 'cw-internal-mail-v1'
    });

    await this.ctx.storage.put(`sent/${messageId}`, {
      messageId,
      threadId: resolvedThreadId,
      toMemberId: cleanRecipient,
      subject: payload.subject,
      body: payload.body,
      sentAtMs,
      feedKeyHex: comm.feedKeyHex,
      seq: comm.seq,
      confidentialityIndicator: INTERNAL_INDICATOR
    });

    if (operatorMirror) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, comm.feedKeyHex, {
        minBlocks: comm.seq + 1
      });
    }

    return {
      messageId,
      threadId: resolvedThreadId,
      feedKeyHex: comm.feedKeyHex,
      seq: comm.seq,
      confidentialityIndicator: INTERNAL_INDICATOR
    };
  }

  async syncInbox({ senderFeedKeys = [], minBlocks = 0 } = {}) {
    if (minBlocks > 0 && Array.isArray(senderFeedKeys)) {
      for (const fk of senderFeedKeys) {
        await this.ctx.communications.syncRemoteOutbox(fk, { minBlocks });
      }
    }

    const envelopes = await this.ctx.communications.receiveEncrypted({
      topic: 'mail',
      senderFeedKeys
    });

    for (const env of envelopes) {
      const payload = env.payload;
      if (!payload || typeof payload !== 'object' || payload.confidentialityIndicator !== INTERNAL_INDICATOR) {
        throw new SilentDowngradeError('INTERNAL_MAIL_MISSING_E2EE_INDICATOR');
      }
      if (!payload.messageId) continue;

      const inboxKey = `inbox/${payload.messageId}`;
      const existing = await this.ctx.storage.get(inboxKey);
      if (existing) continue;

      const msg = {
        messageId: payload.messageId,
        threadId: payload.threadId || payload.messageId,
        senderId: env.senderId,
        recipientId: this.ctx.memberId,
        subject: String(payload.subject || ''),
        body: String(payload.body || ''),
        sentAt: env.sentAt,
        sentAtMs: payload.sentAtMs || env.sentAt * 1000,
        feedKeyHex: env.feedKeyHex,
        seq: env.seq,
        confidentialityIndicator: INTERNAL_INDICATOR
      };

      await this.ctx.storage.put(inboxKey, msg);
      this.ctx.event.emit('mail:received', msg);
    }

    return this._listSortedInbox();
  }

  async _listSortedInbox() {
    const keys = await this.ctx.storage.listKeys();
    const inboxMessages = [];
    for (const key of keys) {
      if (!key.startsWith('inbox/')) continue;
      const item = await this.ctx.storage.get(key);
      if (item) inboxMessages.push(item);
    }

    inboxMessages.sort(
      (a, b) =>
        (a.sentAtMs - b.sentAtMs) ||
        (a.sentAt - b.sentAt) ||
        String(a.messageId).localeCompare(String(b.messageId))
    );
    return inboxMessages;
  }

  async prepareExternalGatewayEnvelope({
    toExternalAddress,
    subject,
    body,
    replyTo = null,
    inReplyTo = null,
    localDomain = null,
    acknowledgeUnencryptedGateway = false
  }) {
    if (typeof toExternalAddress !== 'string' || toExternalAddress.trim().length === 0) {
      throw new CommonwealthSDKError('toExternalAddress must be a non-empty string', 'ERR_INVALID_REQUEST');
    }
    const cleanAddress = toExternalAddress.trim();
    if (!cleanAddress.includes('@')) {
      throw new SilentDowngradeError(
        'SILENT_DOWNGRADE_FORBIDDEN: internal member IDs must never be routed over the external unencrypted gateway'
      );
    }

    if (typeof localDomain === 'string' && localDomain.trim().length > 0) {
      const angleMatch = cleanAddress.match(/<([^<>]+)>/);
      const addrPart = angleMatch ? angleMatch[1].trim() : cleanAddress;
      const atIdx = addrPart.lastIndexOf('@');
      const recipientDomain = atIdx >= 0 ? addrPart.slice(atIdx + 1).replace(/[<>]/g, '').trim() : '';
      if (recipientDomain.toLowerCase() === localDomain.trim().toLowerCase()) {
        throw new SilentDowngradeError(
          'SILENT_DOWNGRADE_FORBIDDEN: internal commonwealth domain recipients must use peer-to-peer internal mail'
        );
      }
    }

    if (acknowledgeUnencryptedGateway !== true) {
      throw new ExternalGatewayConsentError(
        'EXTERNAL_GATEWAY_CONSENT_REQUIRED: acknowledgeUnencryptedGateway must be true'
      );
    }
    if (!this.ctx.authorization.hasScope(EXTERNAL_GATEWAY_SCOPE)) {
      throw new ExternalGatewayConsentError(
        `EXTERNAL_GATEWAY_SCOPE_REQUIRED: missing "${EXTERNAL_GATEWAY_SCOPE}"`
      );
    }

    return {
      envelopeId: crypto.randomUUID(),
      toExternalAddress: cleanAddress,
      subject: String(subject || ''),
      body: String(body || ''),
      replyTo: replyTo ? String(replyTo).trim() : null,
      inReplyTo: inReplyTo ? String(inReplyTo).trim() : null,
      confidentialityIndicator: EXTERNAL_INDICATOR,
      queuedForTier3Gateway: true
    };
  }

  async syncExternalGatewayInbox({
    gatewayFeedKeys = [],
    trustedGatewayEd25519Pubs = null,
    minBlocks = 0
  } = {}) {
    if (!this.ctx.authorization.hasScope(EXTERNAL_GATEWAY_SCOPE)) {
      throw new ExternalGatewayConsentError(
        `EXTERNAL_GATEWAY_SCOPE_REQUIRED: missing "${EXTERNAL_GATEWAY_SCOPE}"`
      );
    }

    if (minBlocks > 0 && Array.isArray(gatewayFeedKeys)) {
      for (const fk of gatewayFeedKeys) {
        await this.ctx.communications.syncRemoteOutbox(fk, { minBlocks });
      }
    }

    const envelopes = await this.ctx.communications.receiveEncrypted({
      topic: EXTERNAL_MAIL_TOPIC,
      senderFeedKeys: gatewayFeedKeys
    });

    let trustedSet = null;
    if (Array.isArray(trustedGatewayEd25519Pubs)) {
      trustedSet = new Set(
        trustedGatewayEd25519Pubs
          .map((pub) => String(pub || '').trim().toLowerCase())
          .filter((pub) => /^[0-9a-f]{64}$/.test(pub))
      );
    }

    for (const env of envelopes) {
      if (trustedSet && !trustedSet.has(String(env.senderEd25519Pub || '').toLowerCase())) {
        throw new SilentDowngradeError('UNTRUSTED_EXTERNAL_GATEWAY_SIGNER');
      }

      const payload = env.payload;
      if (!payload || typeof payload !== 'object' || payload.confidentialityIndicator !== EXTERNAL_INDICATOR) {
        throw new SilentDowngradeError('EXTERNAL_MAIL_MISSING_GATEWAY_INDICATOR');
      }
      if (!payload.messageId) continue;

      const inboxKey = `inbox/${payload.messageId}`;
      const existing = await this.ctx.storage.get(inboxKey);
      if (existing) continue;

      const msg = {
        messageId: payload.messageId,
        threadId: payload.threadId || payload.messageId,
        senderId: env.senderId,
        senderEd25519Pub: env.senderEd25519Pub,
        recipientId: this.ctx.memberId,
        externalFrom: String(payload.externalFrom || ''),
        externalTo: Array.isArray(payload.externalTo) ? payload.externalTo.map(String) : [],
        externalReplyTo: Array.isArray(payload.externalReplyTo) ? payload.externalReplyTo.map(String) : [],
        rfcMessageId: payload.rfcMessageId ? String(payload.rfcMessageId) : null,
        inReplyTo: payload.inReplyTo ? String(payload.inReplyTo) : null,
        authentication:
          payload.authentication && typeof payload.authentication === 'object'
            ? {
                spf: payload.authentication.spf || null,
                dkim: payload.authentication.dkim || null,
                dmarc: payload.authentication.dmarc || null
              }
            : null,
        subject: String(payload.subject || ''),
        body: String(payload.body || ''),
        sentAt: env.sentAt,
        sentAtMs: payload.sentAtMs || env.sentAt * 1000,
        feedKeyHex: env.feedKeyHex,
        seq: env.seq,
        confidentialityIndicator: EXTERNAL_INDICATOR
      };

      await this.ctx.storage.put(inboxKey, msg);
      this.ctx.event.emit('mail:received', msg);
    }

    return this._listSortedInbox();
  }
}

module.exports = {
  MAIL_APP_ID,
  REQUIRED_MAIL_SCOPES,
  INTERNAL_INDICATOR,
  EXTERNAL_INDICATOR,
  EXTERNAL_GATEWAY_SCOPE,
  EXTERNAL_MAIL_TOPIC,
  SilentDowngradeError,
  ExternalGatewayConsentError,
  MailService
};
