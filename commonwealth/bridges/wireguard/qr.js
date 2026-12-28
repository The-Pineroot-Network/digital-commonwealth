'use strict';

/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level L, Versions 1..20).
 */

// [ecCodewordsPerBlock, group1Blocks, group1DataCodewords, group2Blocks, group2DataCodewords]
const LEVEL_L_TABLE = [
  null,
  [7, 1, 19, 0, 0],     // V1
  [10, 1, 34, 0, 0],    // V2
  [15, 1, 55, 0, 0],    // V3
  [20, 1, 80, 0, 0],    // V4
  [26, 1, 108, 0, 0],   // V5
  [18, 2, 68, 0, 0],    // V6
  [20, 2, 78, 0, 0],    // V7
  [24, 2, 97, 0, 0],    // V8
  [30, 2, 116, 0, 0],   // V9
  [18, 2, 68, 2, 69],   // V10
  [20, 4, 81, 0, 0],    // V11
  [24, 2, 92, 2, 93],   // V12
  [26, 4, 107, 0, 0],   // V13
  [30, 3, 115, 1, 116], // V14
  [22, 5, 87, 1, 88],   // V15
  [24, 5, 98, 1, 99],   // V16
  [28, 1, 107, 5, 108], // V17
  [30, 5, 120, 1, 121], // V18
  [28, 3, 113, 4, 114], // V19
  [28, 3, 107, 5, 108]  // V20
];

const ALIGNMENT_CENTERS = [
  null,
  [],                 // V1
  [6, 18],            // V2
  [6, 22],            // V3
  [6, 26],            // V4
  [6, 30],            // V5
  [6, 34],            // V6
  [6, 22, 38],        // V7
  [6, 24, 42],        // V8
  [6, 26, 46],        // V9
  [6, 28, 50],        // V10
  [6, 30, 54],        // V11
  [6, 32, 58],        // V12
  [6, 34, 62],        // V13
  [6, 26, 46, 66],    // V14
  [6, 26, 48, 70],    // V15
  [6, 26, 50, 74],    // V16
  [6, 30, 54, 78],    // V17
  [6, 30, 56, 82],    // V18
  [6, 30, 58, 86],    // V19
  [6, 34, 62, 90]     // V20
];

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
  let poly = [1];
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(dataBytes, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const work = new Uint8Array(dataBytes.length + ecCount);
  work.set(dataBytes, 0);
  for (let i = 0; i < dataBytes.length; i += 1) {
    const factor = work[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j += 1) {
      work[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return work.slice(dataBytes.length);
}

function selectVersionForByteCount(byteLen) {
  for (let v = 1; v <= 20; v += 1) {
    const [, g1B, g1D, g2B, g2D] = LEVEL_L_TABLE[v];
    const totalDataBytes = g1B * g1D + g2B * g2D;
    const countBits = v <= 9 ? 8 : 16;
    const overheadBits = 4 + countBits;
    const capacityBits = totalDataBytes * 8;
    if (overheadBits + byteLen * 8 <= capacityBits) {
      return v;
    }
  }
  throw new RangeError(`Input of ${byteLen} bytes exceeds QR Version 20 Level L capacity`);
}

function buildDataCodewords(bytes, version) {
  const [, g1B, g1D, g2B, g2D] = LEVEL_L_TABLE[version];
  const totalDataBytes = g1B * g1D + g2B * g2D;
  const totalBits = totalDataBytes * 8;
  const bits = [];

  const pushBits = (value, width) => {
    for (let i = width - 1; i >= 0; i -= 1) {
      bits.push((value >>> i) & 1);
    }
  };

  // Byte mode indicator (0100) + character count
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);

  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i], 8);
  }

  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, totalBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) {
    bits.push(0);
  }

  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(totalDataBytes);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) {
      b = (b << 1) | bits[i + j];
    }
    codewords[byteIdx++] = b;
  }

  // Pad bytes 0xEC, 0x11
  let padToggle = 0;
  while (byteIdx < totalDataBytes) {
    codewords[byteIdx++] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }

  return codewords;
}

function buildFinalBitStream(dataCodewords, version) {
  const [ecPerBlock, g1B, g1D, g2B, g2D] = LEVEL_L_TABLE[version];
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (let i = 0; i < g1B; i += 1) {
    const block = dataCodewords.slice(offset, offset + g1D);
    offset += g1D;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEc(block, ecPerBlock));
  }
  for (let i = 0; i < g2B; i += 1) {
    const block = dataCodewords.slice(offset, offset + g2D);
    offset += g2D;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEc(block, ecPerBlock));
  }

  const interleaved = [];
  const maxDataLen = Math.max(g1D, g2D);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (let b = 0; b < dataBlocks.length; b += 1) {
      if (i < dataBlocks[b].length) {
        interleaved.push(dataBlocks[b][i]);
      }
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (let b = 0; b < ecBlocks.length; b += 1) {
      interleaved.push(ecBlocks[b][i]);
    }
  }

  const bits = [];
  for (let i = 0; i < interleaved.length; i += 1) {
    const byte = interleaved[i];
    for (let bit = 7; bit >= 0; bit -= 1) {
      bits.push((byte >>> bit) & 1);
    }
  }
  return bits;
}

function computeFormatBits(maskPattern) {
  // ECC Level L = 0b01
  const data = (0b01 << 3) | (maskPattern & 0b111);
  let rem = data << 10;
  const gen = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= gen << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  const gen = 0x1f25;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= gen << (i - 12);
    }
  }
  return (version << 12) | rem;
}

function createEmptyMatrix(size) {
  const modules = Array.from({ length: size }, () => new Array(size).fill(0));
  const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));
  return { modules, isFunc };
}

function setFuncModule(modules, isFunc, r, c, val) {
  modules[r][c] = val ? 1 : 0;
  isFunc[r][c] = true;
}

function placeFinderPattern(modules, isFunc, size, top, left) {
  for (let dr = -1; dr <= 7; dr += 1) {
    const r = top + dr;
    if (r < 0 || r >= size) continue;
    for (let dc = -1; dc <= 7; dc += 1) {
      const c = left + dc;
      if (c < 0 || c >= size) continue;
      let dark = false;
      if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        dark = dist !== 2;
      }
      setFuncModule(modules, isFunc, r, c, dark);
    }
  }
}

function placeAlignmentPatterns(modules, isFunc, version) {
  const coords = ALIGNMENT_CENTERS[version];
  if (coords.length === 0) return;
  const last = coords.length - 1;
  for (let i = 0; i < coords.length; i += 1) {
    for (let j = 0; j < coords.length; j += 1) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) {
        continue;
      }
      const cr = coords[i];
      const cc = coords[j];
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFuncModule(modules, isFunc, cr + dr, cc + dc, dist === 2 || dist === 0);
        }
      }
    }
  }
}

function placeTimingAndDarkModule(modules, isFunc, size, version) {
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    if (!isFunc[6][i]) {
      setFuncModule(modules, isFunc, 6, i, dark);
    }
    if (!isFunc[i][6]) {
      setFuncModule(modules, isFunc, i, 6, dark);
    }
  }
  setFuncModule(modules, isFunc, 4 * version + 9, 8, 1);
}

function reserveFormatInfo(modules, isFunc, size) {
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFuncModule(modules, isFunc, 8, i, 0);
      setFuncModule(modules, isFunc, i, 8, 0);
    }
  }
  for (let i = 0; i < 7; i += 1) {
    setFuncModule(modules, isFunc, size - 1 - i, 8, 0);
  }
  for (let i = 0; i < 8; i += 1) {
    setFuncModule(modules, isFunc, 8, size - 8 + i, 0);
  }
}

function writeFormatInfo(modules, size, maskPattern) {
  const fmt = computeFormatBits(maskPattern);

  // Copy 1 around top-left finder (bit 14 -> (8,0) .. bit 0 -> (0,8))
  const copy1Coords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  for (let i = 0; i < 15; i += 1) {
    const bit = (fmt >>> (14 - i)) & 1;
    const [r, c] = copy1Coords[i];
    modules[r][c] = bit;
  }

  // Copy 2 (bit 14..8 -> bottom-left col 8, bit 7..0 -> top-right row 8)
  for (let i = 0; i < 7; i += 1) {
    modules[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;
  }
  for (let i = 0; i < 8; i += 1) {
    modules[8][size - 8 + i] = (fmt >>> (7 - i)) & 1;
  }
}

function writeVersionInfo(modules, isFunc, size, version) {
  if (version < 7) return;
  const bits = computeVersionBits(version);
  for (let i = 0; i < 18; i += 1) {
    const bit = (bits >>> i) & 1;
    const a = Math.floor(i / 3);
    const b = size - 11 + (i % 3);
    setFuncModule(modules, isFunc, b, a, bit);
    setFuncModule(modules, isFunc, a, b, bit);
  }
}

function placeDataBits(modules, isFunc, size, bits) {
  let bitIdx = 0;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) {
      rightCol -= 1;
    }
    for (let vert = 0; vert < size; vert += 1) {
      const r = upward ? size - 1 - vert : vert;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = rightCol - dx;
        if (isFunc[r][c]) continue;
        modules[r][c] = bitIdx < bits.length ? bits[bitIdx++] : 0;
      }
    }
    upward = !upward;
  }
}

const MASK_FUNCTIONS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
];

function applyMask(baseModules, isFunc, size, maskPattern) {
  const maskFn = MASK_FUNCTIONS[maskPattern];
  const out = Array.from({ length: size }, (_, r) => {
    const row = new Array(size);
    const src = baseModules[r];
    for (let c = 0; c < size; c += 1) {
      row[c] = !isFunc[r][c] && maskFn(r, c) ? src[c] ^ 1 : src[c];
    }
    return row;
  });
  writeFormatInfo(out, size, maskPattern);
  return out;
}

function evaluatePenalty(modules, size) {
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in rows and columns
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r][c];
      if (modules[r][c + 1] === v && modules[r + 1][c] === v && modules[r + 1][c + 1] === v) {
        penalty += 3;
      }
    }
  }

  // Rule 3: 1:1:3:1:1 pattern with 4 light modules on either side
  const checkFinderLike = (line) => {
    let hits = 0;
    for (let i = 0; i <= line.length - 11; i += 1) {
      const matchA =
        line[i] === 1 &&
        line[i + 1] === 0 &&
        line[i + 2] === 1 &&
        line[i + 3] === 1 &&
        line[i + 4] === 1 &&
        line[i + 5] === 0 &&
        line[i + 6] === 1 &&
        line[i + 7] === 0 &&
        line[i + 8] === 0 &&
        line[i + 9] === 0 &&
        line[i + 10] === 0;
      const matchB =
        line[i] === 0 &&
        line[i + 1] === 0 &&
        line[i + 2] === 0 &&
        line[i + 3] === 0 &&
        line[i + 4] === 1 &&
        line[i + 5] === 0 &&
        line[i + 6] === 1 &&
        line[i + 7] === 1 &&
        line[i + 8] === 1 &&
        line[i + 9] === 0 &&
        line[i + 10] === 1;
      if (matchA || matchB) hits += 1;
    }
    return hits * 40;
  };

  for (let r = 0; r < size; r += 1) {
    penalty += checkFinderLike(modules[r]);
  }
  const colBuf = new Array(size);
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r < size; r += 1) colBuf[r] = modules[r][c];
    penalty += checkFinderLike(colBuf);
  }

  // Rule 4: dark module ratio deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c] === 1) darkCount += 1;
    }
  }
  const percent = (darkCount * 100) / (size * size);
  const prev5 = Math.floor(percent / 5) * 5;
  const next5 = prev5 + 5;
  const k = Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5);
  penalty += k * 10;

  return penalty;
}

/**
 * Encode text into a QR Code matrix (Byte mode, ECC Level L, Versions 1..20).
 *
 * @param {string|Buffer|Uint8Array} text
 * @returns {{ version: number, size: number, modules: number[][] }}
 */
function encodeQrMatrix(text) {
  let bytes;
  if (typeof text === 'string') {
    bytes = Buffer.from(text, 'utf8');
  } else if (Buffer.isBuffer(text) || text instanceof Uint8Array) {
    bytes = text;
  } else {
    throw new TypeError('QR input must be a string, Buffer, or Uint8Array');
  }

  const version = selectVersionForByteCount(bytes.length);
  const size = 17 + 4 * version;
  const dataCodewords = buildDataCodewords(bytes, version);
  const bits = buildFinalBitStream(dataCodewords, version);

  const { modules, isFunc } = createEmptyMatrix(size);
  placeFinderPattern(modules, isFunc, size, 0, 0);
  placeFinderPattern(modules, isFunc, size, 0, size - 7);
  placeFinderPattern(modules, isFunc, size, size - 7, 0);
  placeAlignmentPatterns(modules, isFunc, version);
  placeTimingAndDarkModule(modules, isFunc, size, version);
  reserveFormatInfo(modules, isFunc, size);
  writeVersionInfo(modules, isFunc, size, version);
  placeDataBits(modules, isFunc, size, bits);

  let bestModules = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMask(modules, isFunc, size, mask);
    const penalty = evaluatePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestModules = candidate;
    }
  }

  return {
    version,
    size,
    modules: bestModules
  };
}

/**
 * Render a QR code as a multi-line UTF-8 half-block string for terminals.
 *
 * @param {string|Buffer|Uint8Array} text
 * @param {{ quietZone?: number }} [options]
 * @returns {string}
 */
function renderQrTerminal(text, { quietZone = 2 } = {}) {
  if (!Number.isInteger(quietZone) || quietZone < 0) {
    throw new RangeError('quietZone must be a non-negative integer');
  }
  const { size, modules } = encodeQrMatrix(text);
  const total = size + 2 * quietZone;

  const getMod = (r, c) => {
    const mr = r - quietZone;
    const mc = c - quietZone;
    if (mr < 0 || mr >= size || mc < 0 || mc >= size) return 0;
    return modules[mr][mc];
  };

  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let line = '';
    for (let c = 0; c < total; c += 1) {
      const top = getMod(r, c);
      const bot = r + 1 < total ? getMod(r + 1, c) : 0;
      if (top === 1 && bot === 1) {
        line += '█';
      } else if (top === 1 && bot === 0) {
        line += '▀';
      } else if (top === 0 && bot === 1) {
        line += '▄';
      } else {
        line += ' ';
      }
    }
    lines.push(line);
  }
  return lines.join('\n');
}

/**
 * Render a QR code as a crisp single-path SVG string.
 *
 * @param {string|Buffer|Uint8Array} text
 * @param {{ quietZone?: number, moduleSize?: number }} [options]
 * @returns {string}
 */
function renderQrSvg(text, { quietZone = 4, moduleSize = 4 } = {}) {
  if (!Number.isInteger(quietZone) || quietZone < 0) {
    throw new RangeError('quietZone must be a non-negative integer');
  }
  if (!Number.isFinite(moduleSize) || moduleSize <= 0) {
    throw new RangeError('moduleSize must be a positive number');
  }
  const { size, modules } = encodeQrMatrix(text);
  const dim = (size + 2 * quietZone) * moduleSize;

  const parts = [];
  for (let r = 0; r < size; r += 1) {
    let c = 0;
    while (c < size) {
      if (modules[r][c] !== 1) {
        c += 1;
        continue;
      }
      const startC = c;
      while (c < size && modules[r][c] === 1) {
        c += 1;
      }
      const x = (startC + quietZone) * moduleSize;
      const y = (r + quietZone) * moduleSize;
      const w = (c - startC) * moduleSize;
      parts.push(`M${x},${y}h${w}v${moduleSize}h-${w}z`);
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" ` +
    `width="${dim}" height="${dim}" shape-rendering="crispEdges">` +
    `<rect width="${dim}" height="${dim}" fill="#ffffff"/>` +
    `<path d="${parts.join('')}" fill="#000000"/>` +
    `</svg>`
  );
}

module.exports = {
  LEVEL_L_TABLE,
  ALIGNMENT_CENTERS,
  encodeQrMatrix,
  renderQrTerminal,
  renderQrSvg
};
