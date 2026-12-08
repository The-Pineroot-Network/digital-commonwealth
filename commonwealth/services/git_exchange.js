'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { CommonwealthSDKError } = require('../packages/sdk/errors');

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

class GitExchangeService {
  constructor(appContext) {
    assertGitContext(appContext);
    this.ctx = appContext;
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
    const pub = await this.ctx.publishing.publishEntry({
      feedName: `repo-${cleanSlug}`,
      content: {
        repoSlug: cleanSlug,
        description: String(description || ''),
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

    if (operatorMirror) {
      await this.ctx.federation.mirrorFeedOnOperator(operatorMirror, pub.feedKeyHex, {
        minBlocks: pub.seq + 1
      });
    }

    return {
      repoSlug: cleanSlug,
      description: String(description || ''),
      headCommit,
      bundleSha256,
      feedKeyHex: pub.feedKeyHex,
      seq: pub.seq,
      entry: pub.entry
    };
  }

  async cloneRepositoryFromFeed({ feedKeyHex, targetDir, minBlocks = 1 }) {
    if (typeof targetDir !== 'string' || targetDir.trim().length === 0) {
      throw new CommonwealthSDKError('targetDir must be a non-empty path', 'ERR_INVALID_REQUEST');
    }

    const entries = await this.ctx.publishing.fetchFeed({ feedKeyHex, minBlocks });
    const bundleEntries = entries.filter(
      (entry) =>
        entry &&
        entry.content &&
        typeof entry.content.bundleBase64 === 'string' &&
        (!entry.metadata || entry.metadata.kind === 'git-bundle')
    );

    if (bundleEntries.length === 0) {
      throw new GitExchangeError('NO_GIT_BUNDLE_FOUND');
    }

    const latest = bundleEntries[bundleEntries.length - 1];
    const { repoSlug, headCommit, bundleSha256, bundleBase64 } = latest.content;
    const bundleBytes = Buffer.from(bundleBase64, 'base64');
    const actualSha256 = crypto.createHash('sha256').update(bundleBytes).digest('hex');
    if (actualSha256 !== bundleSha256) {
      throw new GitExchangeError('BUNDLE_DIGEST_MISMATCH');
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-git-clone-'));
    const tmpBundlePath = path.join(tmpDir, `${repoSlug || 'repo'}.bundle`);
    try {
      fs.writeFileSync(tmpBundlePath, bundleBytes);
      execFileSync('git', ['bundle', 'verify', tmpBundlePath], {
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
  GIT_APP_ID,
  REQUIRED_GIT_SCOPES,
  GitExchangeError,
  GitExchangeService
};
