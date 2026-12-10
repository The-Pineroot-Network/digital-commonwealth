'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { CommonwealthSDKError } = require('../packages/sdk/errors');

const DEFAULT_MAX_INLINE_BUNDLE_BYTES = 2 * 1024 * 1024;
const GIT_APP_ID = 'cw_git_exchange';
const REQUIRED_GIT_SCOPES = Object.freeze([
  'publishing:write',
  'publishing:read',
  'federation:sync',
  'application_discovery:publish',
  'application_discovery:read',
  'application_discovery:install'
]);

const REPO_SLUG_RE = /^[a-zA-Z0-9._-]+$/;

class GitExchangeError extends Error {
  constructor(codeOrMessage, details = null) {
    super(codeOrMessage);
    this.name = 'GitExchangeError';
    this.code = codeOrMessage;
    if (details !== null && details !== undefined) {
      this.details = details;
    }
  }
}

function validateRepoSlug(repoSlug) {
  if (typeof repoSlug !== 'string' || repoSlug.trim().length === 0 || repoSlug.includes('..') || !REPO_SLUG_RE.test(repoSlug.trim())) {
    throw new CommonwealthSDKError('repoSlug must be a valid non-empty identifier', 'ERR_INVALID_REQUEST');
  }
  return repoSlug.trim();
}

function assertGitContext(appContext) {
  if (
    !appContext ||
    typeof appContext !== 'object' ||
    appContext.appId !== GIT_APP_ID ||
    !appContext.publishing ||
    !appContext.federation ||
    !appContext.applicationDiscovery
  ) {
    throw new CommonwealthSDKError(
      `GitExchangeService requires a valid AppContext for "${GIT_APP_ID}"`,
      'ERR_INVALID_REQUEST'
    );
  }
}

function isBundleManifestEntry(entry) {
  return Boolean(
    entry &&
      entry.content &&
      (!entry.metadata || entry.metadata.kind === 'git-bundle') &&
      (typeof entry.content.bundleBase64 === 'string' ||
        (Number.isInteger(entry.content.chunkCount) && entry.content.chunkCount > 0))
  );
}

function isMatchingBundleChunk(entry, bundleSha256, uploadId) {
  return Boolean(
    entry &&
      entry.metadata?.kind === 'git-bundle-chunk' &&
      entry.content?.bundleSha256 === bundleSha256 &&
      (!uploadId || entry.content?.uploadId === uploadId) &&
      Number.isInteger(entry.content?.chunkIndex)
  );
}

function hasAllChunksForManifest(entries, manifestContent) {
  if (!manifestContent) return false;
  if (typeof manifestContent.bundleBase64 === 'string') return true;
  const { chunkCount, bundleSha256, uploadId } = manifestContent;
  if (!Number.isInteger(chunkCount) || chunkCount <= 0) return false;
  const seen = new Set();
  for (const entry of entries) {
    if (
      isMatchingBundleChunk(entry, bundleSha256, uploadId) &&
      entry.content.chunkIndex >= 0 &&
      entry.content.chunkIndex < chunkCount
    ) {
      seen.add(entry.content.chunkIndex);
    }
  }
  return seen.size === chunkCount;
}

class GitExchangeService {
  constructor(appContext, options = {}) {
    assertGitContext(appContext);
    this.ctx = appContext;
    const maxInlineBundleBytes =
      options && options.maxInlineBundleBytes !== undefined
        ? options.maxInlineBundleBytes
        : DEFAULT_MAX_INLINE_BUNDLE_BYTES;
    if (!Number.isInteger(maxInlineBundleBytes) || maxInlineBundleBytes <= 0) {
      throw new CommonwealthSDKError(
        'maxInlineBundleBytes must be a positive integer',
        'ERR_INVALID_REQUEST'
      );
    }
    this.maxInlineBundleBytes = maxInlineBundleBytes;
  }

  async publishRepositoryBundle({ repoDir, repoSlug, description = '', operatorMirror = null }) {
    const cleanSlug = validateRepoSlug(repoSlug);
    if (typeof repoDir !== 'string' || repoDir.trim().length === 0) {
      throw new CommonwealthSDKError('repoDir must be a non-empty path', 'ERR_INVALID_REQUEST');
    }

    let headCommit;
    try {
      headCommit = execFileSync('git', ['-C', repoDir, 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      }).trim();
    } catch (err) {
      throw new GitExchangeError(`GIT_REV_PARSE_FAILED: ${err.message}`);
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-git-pub-'));
    const tmpBundlePath = path.join(tmpDir, `${cleanSlug}.bundle`);
    let bundleBytes;
    try {
      execFileSync('git', ['-C', repoDir, 'bundle', 'create', tmpBundlePath, '--all'], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
      bundleBytes = fs.readFileSync(tmpBundlePath);
    } catch (err) {
      throw new GitExchangeError(`GIT_BUNDLE_CREATE_FAILED: ${err.message}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    const bundleSha256 = crypto.createHash('sha256').update(bundleBytes).digest('hex');
    const cleanDescription = String(description || '');
    let pub;
    let chunkCount = 1;

    if (bundleBytes.length <= this.maxInlineBundleBytes) {
      pub = await this.ctx.publishing.publishEntry({
        feedName: `repo-${cleanSlug}`,
        content: {
          repoSlug: cleanSlug,
          description: cleanDescription,
          headCommit,
          bundleSha256,
          bundleBase64: bundleBytes.toString('base64')
        },
        metadata: {
          visibility: 'public',
          kind: 'git-bundle',
          repoSlug: cleanSlug
        }
      });
    } else {
      const chunkSize = this.maxInlineBundleBytes;
      chunkCount = Math.ceil(bundleBytes.length / chunkSize);
      const uploadId = crypto.randomUUID();

      for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex++) {
        const slice = bundleBytes.subarray(
          chunkIndex * chunkSize,
          Math.min(bundleBytes.length, (chunkIndex + 1) * chunkSize)
        );
        const chunkSha256 = crypto.createHash('sha256').update(slice).digest('hex');
        await this.ctx.publishing.publishEntry({
          feedName: `repo-${cleanSlug}`,
          content: {
            repoSlug: cleanSlug,
            uploadId,
            bundleSha256,
            chunkIndex,
            chunkCount,
            chunkSha256,
            chunkBase64: slice.toString('base64')
          },
          metadata: {
            visibility: 'public',
            kind: 'git-bundle-chunk',
            repoSlug: cleanSlug
          }
        });
      }

      pub = await this.ctx.publishing.publishEntry({
        feedName: `repo-${cleanSlug}`,
        content: {
          repoSlug: cleanSlug,
          description: cleanDescription,
          headCommit,
          uploadId,
          bundleSha256,
          byteLength: bundleBytes.length,
          chunkCount
        },
        metadata: {
          visibility: 'public',
          kind: 'git-bundle',
          repoSlug: cleanSlug
        }
      });
    }

    if (operatorMirror) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, pub.feedKeyHex, {
        minBlocks: pub.seq + 1
      });
    }

    return {
      repoSlug: cleanSlug,
      description: cleanDescription,
      headCommit,
      bundleSha256,
      feedKeyHex: pub.feedKeyHex,
      seq: pub.seq,
      chunkCount,
      entry: pub.entry
    };
  }

  async cloneRepositoryFromFeed({ feedKeyHex, targetDir, minBlocks = 1, timeoutMs = 60000 }) {
    if (typeof targetDir !== 'string' || targetDir.trim().length === 0) {
      throw new CommonwealthSDKError('targetDir must be a non-empty path', 'ERR_INVALID_REQUEST');
    }

    let entries = await this.ctx.publishing.fetchFeed({ feedKeyHex, minBlocks, tail: 1, timeoutMs });
    const tail = entries[entries.length - 1];
    if (
      tail &&
      tail.metadata &&
      tail.metadata.kind === 'git-bundle-chunk' &&
      Number.isInteger(tail.content?.chunkCount) &&
      Number.isInteger(tail.content?.chunkIndex)
    ) {
      const expectedMin = entries.length + (tail.content.chunkCount - tail.content.chunkIndex);
      entries = await this.ctx.publishing.fetchFeed({
        feedKeyHex,
        minBlocks: expectedMin,
        tail: tail.content.chunkCount + 1,
        timeoutMs
      });
    } else if (
      entries.length === 1 &&
      tail &&
      (!tail.metadata || tail.metadata.kind === 'git-bundle') &&
      typeof tail.content?.bundleBase64 !== 'string' &&
      Number.isInteger(tail.content?.chunkCount) &&
      tail.content.chunkCount > 0
    ) {
      entries = await this.ctx.publishing.fetchFeed({
        feedKeyHex,
        minBlocks,
        tail: tail.content.chunkCount + 1,
        timeoutMs
      });
      const latestTailManifest = entries[entries.length - 1];
      if (
        latestTailManifest &&
        latestTailManifest.content &&
        !hasAllChunksForManifest(entries, latestTailManifest.content)
      ) {
        entries = await this.ctx.publishing.fetchFeed({ feedKeyHex, minBlocks, timeoutMs });
      }
    } else if (entries.length === 1 && !isBundleManifestEntry(tail)) {
      entries = await this.ctx.publishing.fetchFeed({ feedKeyHex, minBlocks, timeoutMs });
    }

    const bundleEntries = entries.filter(isBundleManifestEntry);

    if (bundleEntries.length === 0) {
      throw new GitExchangeError('NO_GIT_BUNDLE_FOUND');
    }

    const latest = bundleEntries[bundleEntries.length - 1];
    const { repoSlug, headCommit, bundleSha256 } = latest.content;
    let bundleBytes;
    if (typeof latest.content.bundleBase64 === 'string') {
      bundleBytes = Buffer.from(latest.content.bundleBase64, 'base64');
    } else {
      const { chunkCount, uploadId, byteLength } = latest.content;
      const chunkMap = new Map();
      for (const entry of entries) {
        if (isMatchingBundleChunk(entry, bundleSha256, uploadId)) {
          chunkMap.set(entry.content.chunkIndex, entry.content);
        }
      }

      const chunks = [];
      for (let i = 0; i < chunkCount; i++) {
        const chunk = chunkMap.get(i);
        if (!chunk || typeof chunk.chunkBase64 !== 'string') {
          throw new GitExchangeError(`MISSING_GIT_BUNDLE_CHUNK_${i}`);
        }
        const chunkBuf = Buffer.from(chunk.chunkBase64, 'base64');
        const chunkSha256 = crypto.createHash('sha256').update(chunkBuf).digest('hex');
        if (chunkSha256 !== chunk.chunkSha256) {
          throw new GitExchangeError('BUNDLE_CHUNK_DIGEST_MISMATCH');
        }
        chunks.push(chunkBuf);
      }

      bundleBytes = Buffer.concat(chunks);
      if (Number.isInteger(byteLength) && bundleBytes.length !== byteLength) {
        throw new GitExchangeError('BUNDLE_LENGTH_MISMATCH');
      }
    }

    const actualSha256 = crypto.createHash('sha256').update(bundleBytes).digest('hex');
    if (actualSha256 !== bundleSha256) {
      throw new GitExchangeError('BUNDLE_DIGEST_MISMATCH');
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-git-clone-'));
    const tmpBundlePath = path.join(tmpDir, `${repoSlug || 'repo'}.bundle`);
    const tmpVerifyDir = path.join(tmpDir, 'verify.git');
    try {
      fs.writeFileSync(tmpBundlePath, bundleBytes);
      execFileSync('git', ['init', '--bare', '--quiet', tmpVerifyDir], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
      execFileSync('git', ['-C', tmpVerifyDir, 'bundle', 'verify', tmpBundlePath], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
      execFileSync('git', ['clone', tmpBundlePath, targetDir], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      if (err instanceof GitExchangeError) throw err;
      throw new GitExchangeError(`GIT_CLONE_FAILED: ${err.message}`);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    return {
      repoSlug,
      headCommit,
      targetDir,
      bundleSha256,
      authorId: latest.authorId
    };
  }

  async publishIssueOrPatch({
    repoSlug,
    kind = 'patch',
    title,
    body,
    diffText = '',
    operatorMirror = null
  }) {
    const cleanSlug = validateRepoSlug(repoSlug);
    if (kind !== 'issue' && kind !== 'patch') {
      throw new GitExchangeError('INVALID_COLLAB_KIND: expected "issue" or "patch"');
    }

    const itemId = crypto.randomUUID();
    const createdAt = Date.now();
    const pub = await this.ctx.publishing.publishEntry({
      feedName: `repo-collab-${cleanSlug}`,
      content: {
        itemId,
        repoSlug: cleanSlug,
        kind,
        title: String(title || ''),
        body: String(body || ''),
        diffText: String(diffText || ''),
        createdAt
      },
      metadata: {
        visibility: 'public',
        kind,
        repoSlug: cleanSlug
      }
    });

    if (operatorMirror) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, pub.feedKeyHex, {
        minBlocks: pub.seq + 1
      });
    }

    return {
      itemId,
      repoSlug: cleanSlug,
      kind,
      title: String(title || ''),
      body: String(body || ''),
      diffText: String(diffText || ''),
      createdAt,
      feedKeyHex: pub.feedKeyHex,
      seq: pub.seq,
      entry: pub.entry
    };
  }

  async listIssuesAndPatches({ feedKeyHex, minBlocks = 0 }) {
    const entries = await this.ctx.publishing.fetchFeed({ feedKeyHex, minBlocks });
    return entries
      .filter((entry) => entry && entry.content && (entry.content.kind === 'issue' || entry.content.kind === 'patch'))
      .map((entry) => ({
        itemId: entry.content.itemId,
        repoSlug: entry.content.repoSlug,
        kind: entry.content.kind,
        title: entry.content.title,
        body: entry.content.body,
        diffText: entry.content.diffText,
        createdAt: entry.content.createdAt,
        authorId: entry.authorId,
        publishedAt: entry.publishedAt,
        signature: entry.signature
      }));
  }

  async publishBuilderPackage({
    targetAppId,
    version,
    pearLink,
    files,
    requestedScopes = [],
    summary = '',
    operatorMirror = null
  }) {
    const result = await this.ctx.applicationDiscovery.publishAppBundle({
      targetAppId,
      version,
      pearLink,
      files,
      requestedScopes,
      summary
    });

    if (operatorMirror) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, result.directoryFeedKeyHex, {
        minBlocks: result.seq + 1
      });
    }

    return result;
  }

  async installBuilderPackage({
    directoryFeedKeyHex,
    targetAppId,
    approvedByUser = false,
    minBlocks = 1,
    ttlSeconds = 86400
  }) {
    const apps = await this.ctx.applicationDiscovery.listApps({
      directoryFeedKeyHex,
      minBlocks
    });

    const matches = apps.filter((app) => app.targetAppId === targetAppId);
    if (matches.length === 0) {
      throw new GitExchangeError(`PACKAGE_NOT_FOUND: ${targetAppId}`);
    }

    const latest = matches[matches.length - 1];
    return this.ctx.applicationDiscovery.installApp({
      bundlePackage: latest.bundlePackage,
      approvedByUser,
      ttlSeconds
    });
  }
}

module.exports = {
  DEFAULT_MAX_INLINE_BUNDLE_BYTES,
  GIT_APP_ID,
  REQUIRED_GIT_SCOPES,
  GitExchangeError,
  GitExchangeService
};
