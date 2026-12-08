'use strict';

const crypto = require('node:crypto');
const { toExactBuffer, sha256Hex } = require('./crypto');

/**
 * GF(256) addition (and subtraction), identical to bitwise XOR.
 */
function gfAdd(a, b) {
  return (a ^ b) & 0xff;
}

/**
 * GF(256) multiplication modulo AES irreducible polynomial 0x11b (x^8 + x^4 + x^3 + x + 1).
 */
function gfMul(a, b) {
  let x = a & 0xff;
  let y = b & 0xff;
  let res = 0;
  for (let i = 0; i < 8; i++) {
    if (y & 1) {
      res ^= x;
    }
    const hi = x & 0x80;
    x = (x << 1) & 0xff;
    if (hi) {
      x ^= 0x1b;
    }
    y >>= 1;
  }
  return res;
}

function gfPow(base, exp) {
  let res = 1;
  let b = base & 0xff;
  let e = exp;
  while (e > 0) {
    if (e & 1) {
      res = gfMul(res, b);
    }
    b = gfMul(b, b);
    e >>= 1;
  }
  return res;
}

/**
 * GF(256) division using Fermat's Little Theorem (b^-1 = b^254 in GF(2^8)).
 */
function gfDiv(a, b) {
  const denom = b & 0xff;
  if (denom === 0) {
    throw new RangeError('GF(256) division by zero');
  }
  const num = a & 0xff;
  if (num === 0) {
    return 0;
  }
  return gfMul(num, gfPow(denom, 254));
}

/**
 * Evaluate a polynomial with coefficients [a_0, a_1, ..., a_{k-1}] at x in GF(256).
 */
function evalPoly(coeffs, x) {
  let acc = 0;
  for (let i = coeffs.length - 1; i >= 0; i--) {
    acc = gfAdd(gfMul(acc, x), coeffs[i]);
  }
  return acc;
}

/**
 * Split a secret Buffer or hex string into Shamir k-of-n shares over GF(256).
 */
function splitSecretShamir(secretBufOrHex, threshold = 2, totalShares = 3) {
  const secretBuf = toExactBuffer(secretBufOrHex, null, 'secretBufOrHex');
  if (secretBuf.length === 0) {
    throw new RangeError('Secret must not be empty');
  }
  if (!Number.isInteger(threshold) || !Number.isInteger(totalShares)) {
    throw new TypeError('threshold and totalShares must be integers');
  }
  if (threshold < 2 || threshold > totalShares || totalShares > 255) {
    throw new RangeError('Must satisfy 2 <= threshold <= totalShares <= 255');
  }

  const checksum = sha256Hex(secretBuf);
  const shareBuffers = Array.from({ length: totalShares }, () => Buffer.alloc(secretBuf.length));

  for (let byteIdx = 0; byteIdx < secretBuf.length; byteIdx++) {
    const coeffs = new Uint8Array(threshold);
    coeffs[0] = secretBuf[byteIdx];
    const rand = crypto.randomBytes(threshold - 1);
    for (let k = 1; k < threshold; k++) {
      coeffs[k] = rand[k - 1];
    }
    for (let shareIdx = 0; shareIdx < totalShares; shareIdx++) {
      shareBuffers[shareIdx][byteIdx] = evalPoly(coeffs, shareIdx + 1);
    }
  }

  return shareBuffers.map((buf, idx) => ({
    version: 1,
    index: idx + 1,
    threshold,
    byteLength: secretBuf.length,
    checksum,
    shareHex: buf.toString('hex')
  }));
}

/**
 * Reconstruct a secret Buffer from at least `threshold` Shamir shares via Lagrange interpolation at x = 0.
 */
function combineSecretShamir(shares) {
  if (!Array.isArray(shares) || shares.length < 2) {
    throw new RangeError('At least 2 shares are required to reconstruct a secret');
  }

  const first = shares[0];
  if (!first || first.version !== 1 || !Number.isInteger(first.threshold) || !Number.isInteger(first.byteLength) || typeof first.checksum !== 'string') {
    throw new TypeError('Malformed Shamir share metadata');
  }

  const { threshold, byteLength, checksum } = first;
  if (threshold < 2 || byteLength <= 0) {
    throw new RangeError('Invalid threshold or byteLength in share');
  }
  if (shares.length < threshold) {
    throw new RangeError(`Insufficient shares: need at least ${threshold}, got ${shares.length}`);
  }

  const seenIndices = new Set();
  const parsed = [];
  for (const share of shares) {
    if (!share || share.version !== 1) {
      throw new TypeError('Unsupported Shamir share version');
    }
    if (!Number.isInteger(share.index) || share.index < 1 || share.index > 255) {
      throw new RangeError(`Invalid share index: ${share && share.index}`);
    }
    if (seenIndices.has(share.index)) {
      throw new Error(`Duplicate Shamir share index: ${share.index}`);
    }
    if (share.threshold !== threshold || share.byteLength !== byteLength || share.checksum !== checksum) {
      throw new Error('Incompatible Shamir shares (metadata mismatch)');
    }
    const buf = toExactBuffer(share.shareHex, byteLength, `share[${share.index}].shareHex`);
    seenIndices.add(share.index);
    parsed.push({ index: share.index, buf });
  }

  const active = parsed.slice(0, threshold);
  const basisAtZero = new Uint8Array(active.length);
  for (let i = 0; i < active.length; i++) {
    let num = 1;
    let den = 1;
    for (let m = 0; m < active.length; m++) {
      if (m === i) continue;
      num = gfMul(num, active[m].index);
      den = gfMul(den, gfAdd(active[i].index, active[m].index));
    }
    basisAtZero[i] = gfDiv(num, den);
  }

  const reconstructed = Buffer.alloc(byteLength);
  for (let byteIdx = 0; byteIdx < byteLength; byteIdx++) {
    let val = 0;
    for (let i = 0; i < active.length; i++) {
      val = gfAdd(val, gfMul(active[i].buf[byteIdx], basisAtZero[i]));
    }
    reconstructed[byteIdx] = val;
  }

  if (sha256Hex(reconstructed) !== checksum) {
    throw new Error('Shamir secret checksum verification failed (corrupted or mismatched shares)');
  }

  return reconstructed;
}

module.exports = {
  gfAdd,
  gfMul,
  gfDiv,
  splitSecretShamir,
  combineSecretShamir
};
