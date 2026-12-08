'use strict';

const crypto = require('node:crypto');
const {
  CommonwealthSDKError,
  DecryptionError
} = require('../packages/sdk/errors');

const CHANNELS_APP_ID = 'cw_channels';
const REQUIRED_CHANNELS_SCOPES = Object.freeze([
  'storage:read:cw_channels',
  'storage:write:cw_channels',
  'communications:send',
  'communications:receive',
  'publishing:write',
  'publishing:read',
  'federation:sync',
  'event:emit'
]);

const SLUG_RE = /^[a-zA-Z0-9._-]+$/;
const PUBLIC_ARCHIVE_NOTICE = 'PUBLIC ARCHIVE: Posts in this channel are publicly readable and indexable.';

class ArchivePolicyError extends Error {
  constructor(codeOrMessage, details = null) {
    super(codeOrMessage);
    this.name = 'ArchivePolicyError';
    this.code = codeOrMessage;
    if (details !== null && details !== undefined) {
      this.details = details;
    }
  }
}

function validateSlug(slug) {
  if (typeof slug !== 'string' || slug.trim().length === 0 || slug.includes('..') || !SLUG_RE.test(slug.trim())) {
    throw new CommonwealthSDKError('Channel slug must be a valid non-empty identifier', 'ERR_INVALID_REQUEST');
  }
  return slug.trim();
}

function assertAppContext(appContext) {
  if (
    !appContext ||
    typeof appContext !== 'object' ||
    appContext.appId !== CHANNELS_APP_ID ||
    !appContext.storage ||
    !appContext.communications ||
    !appContext.publishing ||
    !appContext.federation ||
    !appContext.event
  ) {
    throw new CommonwealthSDKError(
      `ChannelsService requires a valid AppContext for "${CHANNELS_APP_ID}"`,
      'ERR_INVALID_REQUEST'
    );
  }
}

function channelAadBuffer(slug, epoch) {
  return Buffer.from(JSON.stringify({ slug, epoch }), 'utf8');
}

function encryptRoomMessage(roomKeyHex, slug, epoch, payloadObj) {
  const key = Buffer.from(roomKeyHex, 'hex');
  if (key.length !== 32) {
    throw new DecryptionError('Channel room key must be 32 bytes');
  }
  const iv = crypto.randomBytes(12);
  const aad = channelAadBuffer(slug, epoch);
  const plaintext = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const cipher = crypto.createCipheriv('chacha20-poly1305', key, iv, { authTagLength: 16 });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    encrypted: true,
    epoch,
    ivHex: iv.toString('hex'),
    ciphertextHex: ciphertext.toString('hex'),
    authTagHex: authTag.toString('hex')
  };
}

function decryptRoomMessage(roomKeyHex, slug, content) {
  const key = Buffer.from(roomKeyHex, 'hex');
  if (key.length !== 32) {
    throw new DecryptionError('Channel room key must be 32 bytes');
  }
  const iv = Buffer.from(String(content.ivHex || ''), 'hex');
  const ciphertext = Buffer.from(String(content.ciphertextHex || ''), 'hex');
  const authTag = Buffer.from(String(content.authTagHex || ''), 'hex');
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new DecryptionError('Malformed encrypted channel payload');
  }
  const aad = channelAadBuffer(slug, content.epoch);
  const decipher = crypto.createDecipheriv('chacha20-poly1305', key, iv, { authTagLength: 16 });
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);
  try {
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8'));
  } catch (err) {
    throw new DecryptionError(`Failed to decrypt private channel message: ${err.message}`);
  }
}

class ChannelsService {
  constructor(appContext) {
    assertAppContext(appContext);
    this.ctx = appContext;
  }

  _storageKey(slug) {
    return `channel/${slug}`;
  }

  async _collectFeedEntries(feedName, writerFeedKeys = []) {
    const seenSignatures = new Set();
    const entries = [];

    const addEntries = (batch) => {
      for (const entry of batch) {
        if (!entry || typeof entry !== 'object') continue;
        const dedupKey = entry.signature || `${entry.authorId}:${entry.publishedAt}:${JSON.stringify(entry.content)}`;
        if (seenSignatures.has(dedupKey)) continue;
        seenSignatures.add(dedupKey);
        entries.push(entry);
      }
    };

    const localBatch = await this.ctx.publishing.fetchFeed({ feedName });
    addEntries(localBatch);

    const uniqueKeys = [...new Set((writerFeedKeys || []).filter((k) => typeof k === 'string' && k.length > 0))];
    for (const feedKeyHex of uniqueKeys) {
      const remoteBatch = await this.ctx.publishing.fetchFeed({ feedKeyHex });
      addEntries(remoteBatch);
    }

    return entries;
  }

  async createChannel({
    slug,
    title,
    memberIds = [],
    publicArchiveOptIn = false,
    urbitBridgeOptIn = false,
    operatorMirror = null
  }) {
    const cleanSlug = validateSlug(slug);
    const cleanTitle = typeof title === 'string' && title.trim().length > 0 ? title.trim() : cleanSlug;
    const now = Math.floor(Date.now() / 1000);

    if (publicArchiveOptIn === true) {
      const record = {
        slug: cleanSlug,
        title: cleanTitle,
        visibility: 'public-archive',
        nonIndexable: false,
        prohibitAiTraining: true,
        urbitBridgeOptIn: Boolean(urbitBridgeOptIn),
        prePostNotice: PUBLIC_ARCHIVE_NOTICE,
        createdBy: this.ctx.memberId,
        createdAt: now
      };
      await this.ctx.storage.put(this._storageKey(cleanSlug), record);
      return { ...record };
    }

    const epoch = 1;
    const roomKeyHex = crypto.randomBytes(32).toString('hex');
    const record = {
      slug: cleanSlug,
      title: cleanTitle,
      visibility: 'private',
      nonIndexable: true,
      prohibitAiTraining: true,
      urbitBridgeOptIn: false,
      epoch,
      keys: {
        [String(epoch)]: roomKeyHex
      },
      createdBy: this.ctx.memberId,
      createdAt: now
    };
    await this.ctx.storage.put(this._storageKey(cleanSlug), record);

    const recipients = [...new Set((memberIds || []).filter((id) => typeof id === 'string' && id.trim().length > 0 && id !== this.ctx.memberId))];
    let outboxFeedKeyHex = null;
    let outboxMaxSeq = -1;
    const distributedTo = [];

    for (const recipientMemberId of recipients) {
      const comm = await this.ctx.communications.sendEncrypted({
        recipientMemberId,
        topic: 'channel-keys',
        payload: {
          type: 'channel-key',
          slug: cleanSlug,
          title: cleanTitle,
          epoch,
          roomKeyHex
        },
        context: 'cw-channels-key-v1'
      });
      outboxFeedKeyHex = comm.feedKeyHex;
      outboxMaxSeq = Math.max(outboxMaxSeq, comm.seq);
      distributedTo.push(recipientMemberId);
    }

    if (operatorMirror && outboxFeedKeyHex) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, outboxFeedKeyHex, {
        minBlocks: outboxMaxSeq + 1
      });
    }

    return {
      slug: cleanSlug,
      title: cleanTitle,
      visibility: 'private',
      nonIndexable: true,
      prohibitAiTraining: true,
      epoch,
      distributedTo,
      outboxFeedKeyHex
    };
  }

  async syncChannelKeys({ senderFeedKeys = [], minBlocks = 0 } = {}) {
    if (minBlocks > 0 && Array.isArray(senderFeedKeys)) {
      for (const fk of senderFeedKeys) {
        await this.ctx.communications.syncRemoteOutbox(fk, { minBlocks });
      }
    }

    const envelopes = await this.ctx.communications.receiveEncrypted({
      topic: 'channel-keys',
      senderFeedKeys
    });

    const keyEnvelopes = envelopes
      .filter((env) => env.payload && env.payload.type === 'channel-key' && typeof env.payload.slug === 'string')
      .sort((a, b) => (a.payload.epoch || 0) - (b.payload.epoch || 0) || (a.sentAt || 0) - (b.sentAt || 0));

    const synced = [];
    for (const env of keyEnvelopes) {
      const cleanSlug = validateSlug(env.payload.slug);
      const epoch = Number(env.payload.epoch);
      const roomKeyHex = env.payload.roomKeyHex;
      if (!Number.isInteger(epoch) || epoch < 1 || typeof roomKeyHex !== 'string' || roomKeyHex.length !== 64) {
        continue;
      }

      const storageKey = this._storageKey(cleanSlug);
      const existing = await this.ctx.storage.get(storageKey);
      const keys = existing && existing.keys ? { ...existing.keys } : {};
      keys[String(epoch)] = roomKeyHex;

      const updated = {
        slug: cleanSlug,
        title: env.payload.title || (existing && existing.title) || cleanSlug,
        visibility: 'private',
        nonIndexable: true,
        prohibitAiTraining: true,
        urbitBridgeOptIn: false,
        epoch: Math.max(existing && existing.epoch ? existing.epoch : 0, epoch),
        keys,
        createdBy: (existing && existing.createdBy) || env.senderId,
        createdAt: (existing && existing.createdAt) || env.sentAt
      };
      await this.ctx.storage.put(storageKey, updated);
      synced.push({ slug: cleanSlug, epoch, senderId: env.senderId });
    }

    return {
      syncedCount: synced.length,
      synced
    };
  }

  async postPrivateMessage({ slug, text, operatorMirror = null }) {
    const cleanSlug = validateSlug(slug);
    const channel = await this.ctx.storage.get(this._storageKey(cleanSlug));
    if (!channel) {
      throw new ArchivePolicyError('CHANNEL_NOT_FOUND');
    }
    if (channel.visibility !== 'private') {
      throw new ArchivePolicyError('PUBLIC_CHANNEL_CANNOT_POST_PRIVATE');
    }

    const epoch = channel.epoch;
    const roomKeyHex = channel.keys && channel.keys[String(epoch)];
    if (!roomKeyHex) {
      throw new ArchivePolicyError('MISSING_CHANNEL_EPOCH_KEY');
    }

    const postedAt = Date.now();
    const content = encryptRoomMessage(roomKeyHex, cleanSlug, epoch, {
      slug: cleanSlug,
      epoch,
      authorId: this.ctx.memberId,
      text: String(text),
      postedAt
    });

    const pub = await this.ctx.publishing.publishEntry({
      feedName: `chan-priv-${cleanSlug}`,
      content,
      metadata: {
        visibility: 'private',
        nonIndexable: true,
        prohibitAiTraining: true,
        slug: cleanSlug
      }
    });

    if (operatorMirror) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, pub.feedKeyHex, {
        minBlocks: pub.seq + 1
      });
    }

    this.ctx.event.emit(`channel:${cleanSlug}`, {
      slug: cleanSlug,
      epoch,
      authorId: this.ctx.memberId,
      feedKeyHex: pub.feedKeyHex,
      seq: pub.seq,
      postedAt
    });

    return {
      slug: cleanSlug,
      epoch,
      feedKeyHex: pub.feedKeyHex,
      seq: pub.seq,
      postedAt
    };
  }

  async readPrivateChannel({ slug, writerFeedKeys = [], strict = false }) {
    const cleanSlug = validateSlug(slug);
    const channel = await this.ctx.storage.get(this._storageKey(cleanSlug));
    if (!channel) {
      throw new ArchivePolicyError('CHANNEL_NOT_FOUND');
    }
    if (channel.visibility !== 'private') {
      throw new ArchivePolicyError('NOT_A_PRIVATE_CHANNEL');
    }

    const entries = await this._collectFeedEntries(`chan-priv-${cleanSlug}`, writerFeedKeys);
    const messages = [];

    for (const entry of entries) {
      if (entry.feedName !== `chan-priv-${cleanSlug}` && (!entry.metadata || entry.metadata.slug !== cleanSlug)) {
        continue;
      }
      const content = entry.content;
      if (!content || content.encrypted !== true) {
        continue;
      }
      const epoch = content.epoch;
      const roomKeyHex = channel.keys && channel.keys[String(epoch)];
      if (!roomKeyHex) {
        if (strict) {
          throw new DecryptionError(`Missing key for channel "${cleanSlug}" epoch ${epoch}`);
        }
        continue;
      }
      const opened = decryptRoomMessage(roomKeyHex, cleanSlug, content);
      messages.push({
        slug: opened.slug,
        epoch: opened.epoch,
        authorId: opened.authorId,
        text: opened.text,
        postedAt: opened.postedAt,
        publishedAt: entry.publishedAt,
        signature: entry.signature
      });
    }

    messages.sort((a, b) => (a.postedAt - b.postedAt) || (a.publishedAt - b.publishedAt));
    return messages;
  }

  async rotatePrivateChannelKey({ slug, remainingMemberIds = [], operatorMirror = null }) {
    const cleanSlug = validateSlug(slug);
    const storageKey = this._storageKey(cleanSlug);
    const channel = await this.ctx.storage.get(storageKey);
    if (!channel) {
      throw new ArchivePolicyError('CHANNEL_NOT_FOUND');
    }
    if (channel.visibility !== 'private') {
      throw new ArchivePolicyError('PUBLIC_CHANNEL_CANNOT_ROTATE_KEY');
    }

    const nextEpoch = (channel.epoch || 1) + 1;
    const roomKeyHex = crypto.randomBytes(32).toString('hex');
    const updated = {
      ...channel,
      epoch: nextEpoch,
      keys: {
        ...(channel.keys || {}),
        [String(nextEpoch)]: roomKeyHex
      }
    };
    await this.ctx.storage.put(storageKey, updated);

    const recipients = [...new Set((remainingMemberIds || []).filter((id) => typeof id === 'string' && id.trim().length > 0 && id !== this.ctx.memberId))];
    let outboxFeedKeyHex = null;
    let outboxMaxSeq = -1;
    const distributedTo = [];

    for (const recipientMemberId of recipients) {
      const comm = await this.ctx.communications.sendEncrypted({
        recipientMemberId,
        topic: 'channel-keys',
        payload: {
          type: 'channel-key',
          slug: cleanSlug,
          title: channel.title,
          epoch: nextEpoch,
          roomKeyHex
        },
        context: 'cw-channels-key-v1'
      });
      outboxFeedKeyHex = comm.feedKeyHex;
      outboxMaxSeq = Math.max(outboxMaxSeq, comm.seq);
      distributedTo.push(recipientMemberId);
    }

    if (operatorMirror && outboxFeedKeyHex) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, outboxFeedKeyHex, {
        minBlocks: outboxMaxSeq + 1
      });
    }

    return {
      slug: cleanSlug,
      epoch: nextEpoch,
      distributedTo,
      outboxFeedKeyHex
    };
  }

  async postPublicArchiveMessage({
    slug,
    text,
    acknowledgePublicArchive = false,
    operatorMirror = null
  }) {
    const cleanSlug = validateSlug(slug);
    const channel = await this.ctx.storage.get(this._storageKey(cleanSlug));
    if (!channel) {
      throw new ArchivePolicyError('CHANNEL_NOT_FOUND');
    }
    if (channel.visibility === 'private' || channel.nonIndexable === true) {
      throw new ArchivePolicyError('PRIVATE_CHANNEL_CANNOT_POST_PUBLIC');
    }
    if (acknowledgePublicArchive !== true) {
      throw new ArchivePolicyError('PUBLIC_ARCHIVE_CONSENT_REQUIRED');
    }

    const postedAt = Date.now();
    const pub = await this.ctx.publishing.publishEntry({
      feedName: `chan-pub-${cleanSlug}`,
      content: {
        slug: cleanSlug,
        text: String(text),
        postedAt
      },
      metadata: {
        visibility: 'public-archive',
        nonIndexable: false,
        prohibitAiTraining: true,
        urbitBridgeOptIn: Boolean(channel.urbitBridgeOptIn),
        slug: cleanSlug
      }
    });

    if (operatorMirror) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, pub.feedKeyHex, {
        minBlocks: pub.seq + 1
      });
    }

    this.ctx.event.emit(`channel:${cleanSlug}`, {
      slug: cleanSlug,
      visibility: 'public-archive',
      authorId: this.ctx.memberId,
      feedKeyHex: pub.feedKeyHex,
      seq: pub.seq,
      postedAt
    });

    return {
      slug: cleanSlug,
      feedKeyHex: pub.feedKeyHex,
      seq: pub.seq,
      postedAt,
      entry: pub.entry
    };
  }

  async exportPublicKnowledgeArchive({ slug, writerFeedKeys = [] }) {
    const cleanSlug = validateSlug(slug);
    const channel = await this.ctx.storage.get(this._storageKey(cleanSlug));
    if (channel && (channel.visibility === 'private' || channel.nonIndexable === true)) {
      throw new ArchivePolicyError('PRIVATE_CHANNEL_ARCHIVE_FORBIDDEN');
    }
    if (!channel && (!Array.isArray(writerFeedKeys) || writerFeedKeys.length === 0)) {
      throw new ArchivePolicyError('CHANNEL_NOT_FOUND');
    }

    const rawEntries = await this._collectFeedEntries(`chan-pub-${cleanSlug}`, writerFeedKeys);
    const archivedEntries = [];

    for (const entry of rawEntries) {
      const meta = entry.metadata || {};
      if (meta.visibility === 'private' || meta.nonIndexable === true || (entry.content && entry.content.encrypted === true)) {
        throw new ArchivePolicyError('PRIVATE_CHANNEL_ARCHIVE_FORBIDDEN');
      }
      if (entry.feedName !== `chan-pub-${cleanSlug}` && meta.slug !== cleanSlug) {
        continue;
      }
      archivedEntries.push({
        slug: cleanSlug,
        authorId: entry.authorId,
        text: entry.content && typeof entry.content.text === 'string' ? entry.content.text : String(entry.content),
        postedAt: (entry.content && entry.content.postedAt) || entry.publishedAt * 1000,
        publishedAt: entry.publishedAt,
        metadata: meta,
        signature: entry.signature
      });
    }

    archivedEntries.sort((a, b) => (a.postedAt - b.postedAt) || (a.publishedAt - b.publishedAt));

    return {
      slug: cleanSlug,
      visibility: 'public-archive',
      nonIndexable: false,
      prohibitAiTraining: true,
      urbitBridgeOptIn: channel ? Boolean(channel.urbitBridgeOptIn) : false,
      prePostNotice: PUBLIC_ARCHIVE_NOTICE,
      entries: archivedEntries
    };
  }

  async searchPublicArchive({ slug, query, writerFeedKeys = [] }) {
    const exported = await this.exportPublicKnowledgeArchive({ slug, writerFeedKeys });
    const needle = String(query || '').toLowerCase();
    if (!needle) {
      return exported.entries;
    }
    return exported.entries.filter(
      (item) =>
        item.text.toLowerCase().includes(needle) ||
        String(item.authorId || '').toLowerCase().includes(needle)
    );
  }
}

module.exports = {
  CHANNELS_APP_ID,
  REQUIRED_CHANNELS_SCOPES,
  PUBLIC_ARCHIVE_NOTICE,
  ArchivePolicyError,
  ChannelsService
};
