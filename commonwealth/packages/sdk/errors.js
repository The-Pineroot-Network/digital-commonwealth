'use strict';

const FOUNDATION_SELECTED = 'pear-hypercore';
const FOUNDATION_STATUS = 'RATIFIED_PEAR_HYPERCORE_ADR_0001';
const COMPANION_BRIDGES = Object.freeze(['urbit', 'nostr']);
const EXPECTED_CAPABILITY_IDS = Object.freeze([
  'identity',
  'authorization',
  'storage',
  'communications',
  'publishing',
  'federation',
  'event',
  'application_discovery'
]);

class CommonwealthSDKError extends Error {
  constructor(message, code = 'ERR_SDK', details = null) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    if (details !== null && details !== undefined) {
      this.details = details;
    }
  }
}

class PermissionDeniedError extends CommonwealthSDKError {
  constructor(message = 'Permission denied', code = 'ERR_SCOPE_DENIED', details = null) {
    super(message, code, details);
  }
}

class UserConsentRequiredError extends CommonwealthSDKError {
  constructor(
    message = 'Explicit user consent (approvedByUser: true) is required',
    code = 'ERR_USER_CONSENT_REQUIRED',
    details = null
  ) {
    super(message, code, details);
  }
}

class NamespaceViolationError extends CommonwealthSDKError {
  constructor(
    message = 'Namespace or cross-application boundary violation',
    code = 'ERR_NAMESPACE_VIOLATION',
    details = null
  ) {
    super(message, code, details);
  }
}

class SignatureVerificationError extends CommonwealthSDKError {
  constructor(
    message = 'Cryptographic signature or digest verification failed',
    code = 'ERR_INVALID_PROOF',
    details = null
  ) {
    super(message, code, details);
  }
}

class DecryptionError extends CommonwealthSDKError {
  constructor(
    message = 'Authenticated decryption failed',
    code = 'ERR_DECRYPTION_FAILED',
    details = null
  ) {
    super(message, code, details);
  }
}

class IdentityNotFoundError extends CommonwealthSDKError {
  constructor(message = 'Member identity not found', code = 'ERR_NOT_FOUND', details = null) {
    super(message, code, details);
  }
}

class FederationUnavailableError extends CommonwealthSDKError {
  constructor(
    message = 'Federation peer or replica unavailable',
    code = 'ERR_UNAVAILABLE',
    details = null
  ) {
    super(message, code, details);
  }
}

module.exports = {
  FOUNDATION_SELECTED,
  FOUNDATION_STATUS,
  COMPANION_BRIDGES,
  EXPECTED_CAPABILITY_IDS,
  CommonwealthSDKError,
  PermissionDeniedError,
  UserConsentRequiredError,
  NamespaceViolationError,
  SignatureVerificationError,
  DecryptionError,
  IdentityNotFoundError,
  FederationUnavailableError
};
