'use strict';

class BridgePolicyError extends Error {
  constructor(message, code = 'ERR_BRIDGE_POLICY', details = null) {
    super(message);
    this.name = this.constructor.name;
    this.code =
      code === 'ERR_BRIDGE_POLICY' && typeof message === 'string' && /^[A-Z0-9_]+$/.test(message)
        ? message
        : code;
    if (details !== null && details !== undefined) {
      this.details = details;
    }
  }
}

class BridgeVerificationError extends Error {
  constructor(message, code = 'ERR_BRIDGE_VERIFICATION', details = null) {
    super(message);
    this.name = this.constructor.name;
    this.code =
      code === 'ERR_BRIDGE_VERIFICATION' && typeof message === 'string' && /^[A-Z0-9_]+$/.test(message)
        ? message
        : code;
    if (details !== null && details !== undefined) {
      this.details = details;
    }
  }
}

module.exports = {
  BridgePolicyError,
  BridgeVerificationError
};
