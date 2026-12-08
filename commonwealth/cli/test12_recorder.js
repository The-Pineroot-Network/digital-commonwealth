'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const { canonicalJson } = require('../packages/charter');

const ALLOWED_PROFILES = new Set(['pear-hypercore', 'urbit-bridge', 'freenet-mirror']);

const FORBIDDEN_PII_KEYS = new Set([
  'name',
  'fullname',
  'legalname',
  'email',
  'phone',
  'ip',
  'ipaddress',
  'homedir'
]);

const EMAIL_PII_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const IPV4_PII_RE = /(?:^|[^0-9.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:$|[^0-9.])/;
const IPV6_CANDIDATE_RE = /\[?((?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?:%[0-9a-z._-]+)?)\]?/gi;
const UNIX_HOME_PATH_RE = /\/(?:home|Users)\/[A-Za-z0-9._-]+/;
const WIN_HOME_PATH_RE = /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+/i;

class UsabilityValidationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'UsabilityValidationError';
    this.code = code;
  }
}

function containsIpv6Address(text) {
  IPV6_CANDIDATE_RE.lastIndex = 0;
  let match;
  while ((match = IPV6_CANDIDATE_RE.exec(text)) !== null) {
    const candidate = match[1];
    if (net.isIPv6(candidate)) {
      return true;
    }
  }
  return false;
}

function assertNoPiiString(value, fieldPath) {
  if (EMAIL_PII_RE.test(value)) {
    throw new UsabilityValidationError(
      'PII_DETECTED',
      `Email address PII detected in "${fieldPath}"`
    );
  }
  if (IPV4_PII_RE.test(value)) {
    throw new UsabilityValidationError(
      'PII_DETECTED',
      `IPv4 address PII detected in "${fieldPath}"`
    );
  }
  if (containsIpv6Address(value)) {
    throw new UsabilityValidationError(
      'PII_DETECTED',
      `IPv6 address PII detected in "${fieldPath}"`
    );
  }
  if (UNIX_HOME_PATH_RE.test(value) || WIN_HOME_PATH_RE.test(value)) {
    throw new UsabilityValidationError(
      'PII_DETECTED',
      `User home directory path PII detected in "${fieldPath}"`
    );
  }
}

function scanForPii(node, pathPrefix = 'record') {
  if (node === null || node === undefined) {
    return;
  }
  if (typeof node === 'string') {
    assertNoPiiString(node, pathPrefix);
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      scanForPii(node[i], `${pathPrefix}[${i}]`);
    }
    return;
  }
  if (typeof node === 'object') {
    for (const [key, val] of Object.entries(node)) {
      if (FORBIDDEN_PII_KEYS.has(key.toLowerCase())) {
        throw new UsabilityValidationError(
          'PII_DETECTED',
          `Forbidden PII key "${key}" detected at "${pathPrefix}.${key}"`
        );
      }
      scanForPii(val, `${pathPrefix}.${key}`);
    }
  }
}

function validateBlocks(blocks) {
  if (blocks === undefined || blocks === null) {
    return [];
  }
  if (!Array.isArray(blocks)) {
    throw new UsabilityValidationError('INVALID_FIELD', 'blocks must be an array when provided');
  }

  const normalized = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block || typeof block !== 'object' || Array.isArray(block)) {
      throw new UsabilityValidationError('INVALID_FIELD', `blocks[${i}] must be an object`);
    }

    if (typeof block.stepName !== 'string' || block.stepName.trim().length === 0) {
      throw new UsabilityValidationError(
        'INVALID_FIELD',
        `blocks[${i}].stepName must be a non-empty string`
      );
    }

    if (
      typeof block.durationSeconds !== 'number' ||
      !Number.isFinite(block.durationSeconds) ||
      block.durationSeconds < 0
    ) {
      throw new UsabilityValidationError(
        'INVALID_FIELD',
        `blocks[${i}].durationSeconds must be a non-negative finite number`
      );
    }

    const observerIntervened =
      block.observerIntervened === undefined ? false : block.observerIntervened;
    if (typeof observerIntervened !== 'boolean') {
      throw new UsabilityValidationError(
        'INVALID_FIELD',
        `blocks[${i}].observerIntervened must be a boolean`
      );
    }

    if (observerIntervened === true && block.durationSeconds <= 300) {
      throw new UsabilityValidationError(
        'PREMATURE_OBSERVER_INTERVENTION',
        `blocks[${i}] violates 5-minute (300s) zero-assistance rule: observerIntervened is true at ${block.durationSeconds}s`
      );
    }

    const promptOrConcept =
      block.promptOrConcept === undefined || block.promptOrConcept === null
        ? ''
        : block.promptOrConcept;
    if (typeof promptOrConcept !== 'string') {
      throw new UsabilityValidationError(
        'INVALID_FIELD',
        `blocks[${i}].promptOrConcept must be a string`
      );
    }

    if (block.durationSeconds > 300 && promptOrConcept.trim().length === 0) {
      throw new UsabilityValidationError(
        'MISSING_BLOCK_PROMPT_OR_CONCEPT',
        `blocks[${i}] exceeded 300s (${block.durationSeconds}s) and must record a non-empty promptOrConcept`
      );
    }

    normalized.push({
      stepName: block.stepName.trim(),
      durationSeconds: block.durationSeconds,
      observerIntervened,
      promptOrConcept: promptOrConcept.trim()
    });
  }

  return normalized;
}

function validateAndNormalizeUsabilityRecord(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new UsabilityValidationError('INVALID_RECORD', 'Test 12 observation input must be an object');
  }

  if (input.consentObtained !== true) {
    throw new UsabilityValidationError(
      'CONSENT_REQUIRED',
      'Explicit participant consent (consentObtained === true) is required'
    );
  }

  scanForPii(input);

  if (typeof input.participantAlias !== 'string' || input.participantAlias.trim().length === 0) {
    throw new UsabilityValidationError(
      'INVALID_FIELD',
      'participantAlias must be a non-empty pseudonymous string'
    );
  }

  if (typeof input.profile !== 'string' || !ALLOWED_PROFILES.has(input.profile)) {
    throw new UsabilityValidationError(
      'INVALID_PROFILE',
      `profile must be one of: ${[...ALLOWED_PROFILES].join(', ')}`
    );
  }

  if (
    typeof input.startedAt !== 'number' ||
    !Number.isFinite(input.startedAt) ||
    input.startedAt < 0
  ) {
    throw new UsabilityValidationError(
      'INVALID_TIMESTAMPS',
      'startedAt must be a non-negative finite number'
    );
  }

  if (
    typeof input.completedAt !== 'number' ||
    !Number.isFinite(input.completedAt) ||
    input.completedAt < input.startedAt
  ) {
    throw new UsabilityValidationError(
      'INVALID_TIMESTAMPS',
      'completedAt must be a finite number >= startedAt'
    );
  }

  if (typeof input.verifiedPublicGreeting !== 'boolean') {
    throw new UsabilityValidationError(
      'INVALID_FIELD',
      'verifiedPublicGreeting must be a boolean'
    );
  }

  if (typeof input.verifiedEncryptedReply !== 'boolean') {
    throw new UsabilityValidationError(
      'INVALID_FIELD',
      'verifiedEncryptedReply must be a boolean'
    );
  }

  if (!Number.isInteger(input.terminalOrConfigSteps) || input.terminalOrConfigSteps < 0) {
    throw new UsabilityValidationError(
      'INVALID_FIELD',
      'terminalOrConfigSteps must be an integer >= 0'
    );
  }

  const errorRecoveryNotes =
    input.errorRecoveryNotes === undefined || input.errorRecoveryNotes === null
      ? ''
      : input.errorRecoveryNotes;
  if (typeof errorRecoveryNotes !== 'string') {
    throw new UsabilityValidationError('INVALID_FIELD', 'errorRecoveryNotes must be a string');
  }

  const qualitativeFeedback =
    input.qualitativeFeedback === undefined || input.qualitativeFeedback === null
      ? ''
      : input.qualitativeFeedback;
  if (typeof qualitativeFeedback !== 'string') {
    throw new UsabilityValidationError('INVALID_FIELD', 'qualitativeFeedback must be a string');
  }

  const blocks = validateBlocks(input.blocks);
  const interventionCount = blocks.filter((b) => b.observerIntervened).length;
  const elapsedSeconds = input.completedAt - input.startedAt;
  const unassistedCompletion = Boolean(
    input.verifiedPublicGreeting && input.verifiedEncryptedReply && interventionCount === 0
  );

  const normalizedCore = {
    schemaVersion: 'cw-test12-observation:v1',
    participantAlias: input.participantAlias.trim(),
    profile: input.profile,
    consentObtained: true,
    startedAt: input.startedAt,
    completedAt: input.completedAt,
    elapsedSeconds,
    verifiedPublicGreeting: input.verifiedPublicGreeting,
    verifiedEncryptedReply: input.verifiedEncryptedReply,
    terminalOrConfigSteps: input.terminalOrConfigSteps,
    blocks,
    interventionCount,
    unassistedCompletion,
    errorRecoveryNotes: errorRecoveryNotes.trim(),
    qualitativeFeedback: qualitativeFeedback.trim()
  };

  const recordSha256 = crypto
    .createHash('sha256')
    .update(Buffer.from(canonicalJson(normalizedCore), 'utf8'))
    .digest('hex');

  return {
    ...normalizedCore,
    recordSha256
  };
}

module.exports = {
  ALLOWED_PROFILES,
  FORBIDDEN_PII_KEYS,
  UsabilityValidationError,
  validateAndNormalizeUsabilityRecord
};
