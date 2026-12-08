'use strict';

const crypto = require('node:crypto');

const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const Gx = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n;
const Gy = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n;
const G_JACOBIAN = [Gx, Gy, 1n];
const INFINITY_JACOBIAN = [0n, 1n, 0n];
const SQRT_EXP = (P + 1n) >> 2n;

const TAG_HASH_CACHE = new Map();

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest();
}

function taggedHash(tag, msgBuf) {
  let tagHash = TAG_HASH_CACHE.get(tag);
  if (!tagHash) {
    tagHash = sha256(Buffer.from(tag, 'utf8'));
    TAG_HASH_CACHE.set(tag, tagHash);
  }
  return sha256(Buffer.concat([tagHash, tagHash, msgBuf]));
}

function toExactHexBuffer(input, expectedBytes, label) {
  if (Buffer.isBuffer(input)) {
    if (input.length !== expectedBytes) {
      throw new RangeError(`${label} must be ${expectedBytes} bytes`);
    }
    return input;
  }
  if (input instanceof Uint8Array) {
    if (input.length !== expectedBytes) {
      throw new RangeError(`${label} must be ${expectedBytes} bytes`);
    }
    return Buffer.from(input);
  }
  if (typeof input !== 'string') {
    throw new TypeError(`${label} must be a hex string or Buffer`);
  }
  const normalized = input.trim();
  if (normalized.length !== expectedBytes * 2 || !/^[0-9a-fA-F]+$/.test(normalized)) {
    throw new RangeError(`${label} must be a ${expectedBytes * 2}-character hex string`);
  }
  return Buffer.from(normalized, 'hex');
}

function bytesToBigInt(buf) {
  return BigInt('0x' + buf.toString('hex'));
}

function bigIntToBytes32(num) {
  const hex = num.toString(16).padStart(64, '0');
  return Buffer.from(hex, 'hex');
}

function mod(a, m = P) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base, exp, m = P) {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % m;
    }
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

function modInv(a, m = P) {
  let t = 0n;
  let newT = 1n;
  let r = m;
  let newR = mod(a, m);
  if (newR === 0n) {
    throw new Error('Zero has no modular inverse');
  }
  while (newR !== 0n) {
    const q = r / newR;
    [t, newT] = [newT, t - q * newT];
    [r, newR] = [newR, r - q * newR];
  }
  if (r > 1n) {
    throw new Error('Value is not invertible');
  }
  return t < 0n ? t + m : t;
}

function doubleJacobian(pt) {
  const [x1, y1, z1] = pt;
  if (z1 === 0n || y1 === 0n) {
    return INFINITY_JACOBIAN;
  }
  const a = mod(x1 * x1);
  const b = mod(y1 * y1);
  const c = mod(b * b);
  const xPlusB = mod(x1 + b);
  const d = mod(2n * (mod(xPlusB * xPlusB) - a - c));
  const e = mod(3n * a);
  const f = mod(e * e);
  const x3 = mod(f - 2n * d);
  const y3 = mod(e * (d - x3) - 8n * c);
  const z3 = mod(2n * y1 * z1);
  return [x3, y3, z3];
}

function addJacobian(p1, p2) {
  const [x1, y1, z1] = p1;
  const [x2, y2, z2] = p2;
  if (z1 === 0n) return p2;
  if (z2 === 0n) return p1;

  const z1z1 = mod(z1 * z1);
  const z2z2 = mod(z2 * z2);
  const u1 = mod(x1 * z2z2);
  const u2 = mod(x2 * z1z1);
  const s1 = mod(y1 * z2 * z2z2);
  const s2 = mod(y2 * z1 * z1z1);

  if (u1 === u2) {
    if (s1 !== s2) {
      return INFINITY_JACOBIAN;
    }
    return doubleJacobian(p1);
  }

  const h = mod(u2 - u1);
  const i = mod(4n * h * h);
  const j = mod(h * i);
  const r = mod(2n * (s2 - s1));
  const v = mod(u1 * i);
  const x3 = mod(r * r - j - 2n * v);
  const y3 = mod(r * (v - x3) - 2n * s1 * j);
  const zSum = mod(z1 + z2);
  const z3 = mod((mod(zSum * zSum) - z1z1 - z2z2) * h);
  return [x3, y3, z3];
}

function scalarMulJacobian(k, ptJacobian = G_JACOBIAN) {
  if (k === 0n) {
    return INFINITY_JACOBIAN;
  }
  let acc = INFINITY_JACOBIAN;
  let addend = ptJacobian;
  let n = k;
  while (n > 0n) {
    if ((n & 1n) === 1n) {
      acc = addJacobian(acc, addend);
    }
    addend = doubleJacobian(addend);
    n >>= 1n;
  }
  return acc;
}

function toAffine(ptJacobian) {
  const [x, y, z] = ptJacobian;
  if (z === 0n) {
    return null;
  }
  const zInv = modInv(z, P);
  const zInv2 = mod(zInv * zInv);
  const zInv3 = mod(zInv2 * zInv);
  return [mod(x * zInv2), mod(y * zInv3)];
}

function hasEvenY(pt) {
  return pt !== null && (pt[1] & 1n) === 0n;
}

function liftX(x) {
  if (x < 0n || x >= P) {
    return null;
  }
  const c = mod(mod(x * x) * x + 7n);
  const y = modPow(c, SQRT_EXP, P);
  if (mod(y * y) !== c) {
    return null;
  }
  return [x, (y & 1n) === 0n ? y : P - y];
}

function parseValidSecretKey(seckey32Hex) {
  const secBuf = toExactHexBuffer(seckey32Hex, 32, 'seckey32Hex');
  const d0 = bytesToBigInt(secBuf);
  if (d0 < 1n || d0 >= N) {
    throw new RangeError('Secret key must be an integer in [1, N - 1]');
  }
  return d0;
}

/**
 * Derive the 32-byte x-only BIP-340 public key (64-char lowercase hex) from a 32-byte secret key.
 */
function schnorrGetPublicKey(seckey32Hex) {
  const d0 = parseValidSecretKey(seckey32Hex);
  const pt = toAffine(scalarMulJacobian(d0, G_JACOBIAN));
  if (!pt) {
    throw new Error('Derived public key is point at infinity');
  }
  return bigIntToBytes32(pt[0]).toString('hex');
}

/**
 * Produce a 64-byte BIP-340 Schnorr signature (128-char lowercase hex) over a 32-byte message hash.
 */
function schnorrSign(msg32Hex, seckey32Hex, auxRand32Hex = '00'.repeat(32)) {
  const msgBuf = toExactHexBuffer(msg32Hex, 32, 'msg32Hex');
  const d0 = parseValidSecretKey(seckey32Hex);
  const auxBuf = toExactHexBuffer(auxRand32Hex, 32, 'auxRand32Hex');

  const pt = toAffine(scalarMulJacobian(d0, G_JACOBIAN));
  if (!pt) {
    throw new Error('Derived public key is point at infinity');
  }

  const d = hasEvenY(pt) ? d0 : N - d0;
  const t = d ^ bytesToBigInt(taggedHash('BIP0340/aux', auxBuf));
  const pxBytes = bigIntToBytes32(pt[0]);

  const rand = taggedHash(
    'BIP0340/nonce',
    Buffer.concat([bigIntToBytes32(t), pxBytes, msgBuf])
  );
  const k0 = bytesToBigInt(rand) % N;
  if (k0 === 0n) {
    throw new Error('Failure: nonce k0 is zero');
  }

  const rPt = toAffine(scalarMulJacobian(k0, G_JACOBIAN));
  if (!rPt) {
    throw new Error('Nonce point R is point at infinity');
  }
  const k = hasEvenY(rPt) ? k0 : N - k0;
  const rxBytes = bigIntToBytes32(rPt[0]);

  const e = bytesToBigInt(
    taggedHash('BIP0340/challenge', Buffer.concat([rxBytes, pxBytes, msgBuf]))
  ) % N;
  const s = (k + e * d) % N;

  return Buffer.concat([rxBytes, bigIntToBytes32(s)]).toString('hex');
}

/**
 * Verify a 64-byte BIP-340 Schnorr signature against a 32-byte x-only public key and 32-byte message.
 */
function schnorrVerify(msg32Hex, pubkeyX32Hex, sig64Hex) {
  try {
    const msgBuf = toExactHexBuffer(msg32Hex, 32, 'msg32Hex');
    const pubBuf = toExactHexBuffer(pubkeyX32Hex, 32, 'pubkeyX32Hex');
    const sigBuf = toExactHexBuffer(sig64Hex, 64, 'sig64Hex');

    const pPt = liftX(bytesToBigInt(pubBuf));
    if (!pPt) {
      return false;
    }

    const rBytes = sigBuf.subarray(0, 32);
    const sBytes = sigBuf.subarray(32, 64);
    const r = bytesToBigInt(rBytes);
    const s = bytesToBigInt(sBytes);

    if (r >= P || s >= N) {
      return false;
    }

    const e = bytesToBigInt(
      taggedHash('BIP0340/challenge', Buffer.concat([rBytes, pubBuf, msgBuf]))
    ) % N;

    const sG = scalarMulJacobian(s, G_JACOBIAN);
    const negP = [pPt[0], P - pPt[1], 1n];
    const negEP = scalarMulJacobian(e, negP);
    const rPt = toAffine(addJacobian(sG, negEP));

    if (!rPt || !hasEvenY(rPt) || rPt[0] !== r) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  SECP256K1_P: P,
  SECP256K1_N: N,
  SECP256K1_GX: Gx,
  SECP256K1_GY: Gy,
  taggedHash,
  schnorrGetPublicKey,
  schnorrSign,
  schnorrVerify
};
