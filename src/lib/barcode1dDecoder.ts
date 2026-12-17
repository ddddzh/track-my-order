export interface GrayscaleBuffer {
  data: Uint8Array;
  width: number;
  height: number;
}

const CODE128_PATTERNS: readonly number[][] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212',
  '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221',
  '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221',
  '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321',
  '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131',
  '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131',
  '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111',
  '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242',
  '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311',
  '113141', '114131', '311141', '411131', '211412', '211214', '211232',
].map((s) => Array.from(s, (c) => c.charCodeAt(0) - 48));

const CODE128_STOP = [2, 3, 3, 1, 1, 1, 2];

const CODE39_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
const CODE39_BITS: readonly number[] = [
  0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064, 0x109, 0x049, 0x148,
  0x019, 0x118, 0x058, 0x00d, 0x10c, 0x04c, 0x01c, 0x103, 0x043, 0x142, 0x013, 0x112, 0x052,
  0x007, 0x106, 0x046, 0x016, 0x181, 0x0c1, 0x1c0, 0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4,
  0x0a8, 0x0a2, 0x08a, 0x02a, 0x094,
];
const CODE39_STAR_MASK = 0x094;
const CODE39_MAP = new Map<number, string>(
  CODE39_BITS.map((mask, idx) => [mask, CODE39_CHARS[idx]]),
);

const MIN_LOCAL_CONTRAST = 24;

/**
 * Computes block-smoothed local 50% reflectance thresholds along a 1D scanline and extracts
 * sub-pixel alternating `[light_0, dark_0, light_1, ..., dark_{m-1}, light_m]` run widths.
 */
function extractSubpixelRuns(line: Float32Array, blockSize: number): number[] {
  const n = line.length;
  if (n < 32) return [];

  const numBlocks = Math.max(1, Math.ceil(n / blockSize));
  const bMin = new Float32Array(numBlocks);
  const bMax = new Float32Array(numBlocks);

  for (let b = 0; b < numBlocks; b += 1) {
    const start = b * blockSize;
    const end = Math.min(n, start + blockSize);
    let lo = 255;
    let hi = 0;
    for (let i = start; i < end; i += 1) {
      const v = line[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    bMin[b] = lo;
    bMax[b] = hi;
  }

  const bThresh = new Float32Array(numBlocks);
  for (let b = 0; b < numBlocks; b += 1) {
    let lo = bMin[b];
    let hi = bMax[b];
    if (b > 0) {
      if (bMin[b - 1] < lo) lo = bMin[b - 1];
      if (bMax[b - 1] > hi) hi = bMax[b - 1];
    }
    if (b + 1 < numBlocks) {
      if (bMin[b + 1] < lo) lo = bMin[b + 1];
      if (bMax[b + 1] > hi) hi = bMax[b + 1];
    }
    bThresh[b] = hi - lo >= MIN_LOCAL_CONTRAST ? 0.5 * (lo + hi) : -1000;
  }

  const runs: number[] = [];
  let prevEdge = 0;
  let prevDiff = bThresh[0] - line[0];
  let isDark = prevDiff > 0;
  if (isDark) {
    runs.push(0);
  }

  for (let i = 1; i < n; i += 1) {
    const bIdx = Math.min(numBlocks - 1, Math.floor(i / blockSize));
    const curDiff = bThresh[bIdx] - line[i];
    const nextDark = curDiff > 0;
    if (nextDark !== isDark) {
      const denom = prevDiff - curDiff;
      const frac = Math.abs(denom) > 1e-5 ? Math.max(0, Math.min(1, prevDiff / denom)) : 0.5;
      const edgePos = i - 1 + frac;
      runs.push(Math.max(0.05, edgePos - prevEdge));
      prevEdge = edgePos;
      isDark = nextDark;
    }
    prevDiff = curDiff;
  }

  runs.push(Math.max(0.05, n - prevEdge));
  if (isDark) {
    runs.push(0);
  }
  return runs;
}

/**
 * Combined ISO Edge-to-Similar-Edge + Direct Element L1 scorer for a 6-element Code 128 symbol
 * (resilient to thermal ink spread and phone camera glare bloom).
 */
function scoreCode128Pattern(
  runs: readonly number[],
  offset: number,
  pattern: readonly number[],
): number {
  let sum = 0;
  for (let k = 0; k < 6; k += 1) sum += runs[offset + k];
  if (sum <= 0) return 999;

  const scale = 11 / sum;
  let elemErr = 0;
  let edgeErr = 0;
  let prevNorm = runs[offset] * scale;
  elemErr += Math.abs(prevNorm - pattern[0]);

  for (let k = 1; k < 6; k += 1) {
    const curNorm = runs[offset + k] * scale;
    elemErr += Math.abs(curNorm - pattern[k]);
    edgeErr += Math.abs(prevNorm + curNorm - (pattern[k - 1] + pattern[k]));
    prevNorm = curNorm;
  }
  return 0.5 * edgeErr + 0.5 * elemErr;
}

function matchBestCode128Symbol(
  runs: readonly number[],
  offset: number,
  maxCode: number,
): { code: number; score: number; sum: number } {
  let sum = 0;
  for (let k = 0; k < 6; k += 1) sum += runs[offset + k];
  if (sum <= 2) return { code: -1, score: 999, sum: 0 };

  let bestCode = -1;
  let bestScore = 2.35;
  for (let c = 0; c <= maxCode; c += 1) {
    const score = scoreCode128Pattern(runs, offset, CODE128_PATTERNS[c]);
    if (score < bestScore) {
      bestScore = score;
      bestCode = c;
    }
  }
  return { code: bestCode, score: bestScore, sum };
}

function isCode128Stop(runs: readonly number[], offset: number, expectedModule: number): boolean {
  if (offset + 7 >= runs.length) return false;
  let sum = 0;
  for (let k = 0; k < 7; k += 1) sum += runs[offset + k];
  const mod = sum / 13;
  if (mod < expectedModule * 0.55 || mod > expectedModule * 1.8) return false;
  if (runs[offset + 7] < mod * 4.2) return false;

  const scale = 13 / sum;
  let elemErr = 0;
  let edgeErr = 0;
  let prev = runs[offset] * scale;
  elemErr += Math.abs(prev - CODE128_STOP[0]);
  for (let k = 1; k < 7; k += 1) {
    const cur = runs[offset + k] * scale;
    elemErr += Math.abs(cur - CODE128_STOP[k]);
    edgeErr += Math.abs(prev + cur - (CODE128_STOP[k - 1] + CODE128_STOP[k]));
    prev = cur;
  }
  return 0.5 * edgeErr + 0.5 * elemErr <= 2.7;
}

function decodeCode128CharSingle(mode: 'A' | 'B', v: number): string {
  if (mode === 'B') {
    return v >= 0 && v <= 95 ? String.fromCharCode(32 + v) : '';
  }
  if (v >= 0 && v <= 63) return String.fromCharCode(32 + v);
  if (v >= 64 && v <= 95) return String.fromCharCode(v - 64);
  return '';
}

function decodeCode128Payload(startCode: number, dataCodes: readonly number[]): string {
  let mode: 'A' | 'B' | 'C' = startCode === 103 ? 'A' : startCode === 104 ? 'B' : 'C';
  let out = '';

  for (let i = 0; i < dataCodes.length; i += 1) {
    const v = dataCodes[i];
    if (v === 102) {
      out += '\x1d';
    } else if (mode === 'C') {
      if (v <= 99) out += String(v).padStart(2, '0');
      else if (v === 100) mode = 'B';
      else if (v === 101) mode = 'A';
    } else if (v === 99) {
      mode = 'C';
    } else if (mode === 'B' && v === 101) {
      mode = 'A';
    } else if (mode === 'A' && v === 100) {
      mode = 'B';
    } else if (v === 98 && i + 1 < dataCodes.length) {
      i += 1;
      out += decodeCode128CharSingle(mode === 'A' ? 'B' : 'A', dataCodes[i]);
    } else {
      out += decodeCode128CharSingle(mode, v);
    }
  }
  return out;
}

function verifyAndDecodeCode128Sequence(
  startCode: number,
  codes: readonly number[],
): string | null {
  const checkSymbol = codes[codes.length - 1];
  const dataCodes = codes.slice(0, -1);
  let checksum = startCode;
  for (let j = 0; j < dataCodes.length; j += 1) {
    checksum += (j + 1) * dataCodes[j];
  }
  if (checksum % 103 !== checkSymbol) return null;
  const text = decodeCode128Payload(startCode, dataCodes);
  return text.length >= 6 ? text : null;
}

function scanCode128InRuns(runs: readonly number[], found: Set<string>): void {
  const maxStart = runs.length - 19;
  for (let startIdx = 1; startIdx <= maxStart; startIdx += 2) {
    let startCode = -1;
    let bestStartScore = 1.95;
    let startSum = 0;
    for (let k = 0; k < 6; k += 1) startSum += runs[startIdx + k];
    const initMod = startSum / 11;
    if (initMod < 0.8 || runs[startIdx - 1] < initMod * 4.5) continue;

    for (let sc = 103; sc <= 105; sc += 1) {
      const s = scoreCode128Pattern(runs, startIdx, CODE128_PATTERNS[sc]);
      if (s < bestStartScore) {
        bestStartScore = s;
        startCode = sc;
      }
    }
    if (startCode < 0) continue;

    const codes: number[] = [];
    let curMod = initMod;
    let cursor = startIdx + 6;

    while (cursor + 6 < runs.length && codes.length < 48) {
      if (codes.length >= 2 && isCode128Stop(runs, cursor, curMod)) {
        const text = verifyAndDecodeCode128Sequence(startCode, codes);
        if (text) {
          found.add(text);
          startIdx = cursor + 6;
        }
        break;
      }

      const match = matchBestCode128Symbol(runs, cursor, 102);
      if (match.code < 0) break;
      const symMod = match.sum / 11;
      if (symMod < curMod * 0.55 || symMod > curMod * 1.8) break;
      curMod = 0.7 * curMod + 0.3 * symMod;
      codes.push(match.code);
      cursor += 6;
    }
  }
}

function matchCode39NarrowWideMask(runs: readonly number[], offset: number): number {
  const slice = runs.slice(offset, offset + 9);
  const sorted = [...slice].sort((a, b) => a - b);
  const maxNarrow = sorted[5];
  const minWide = sorted[6];
  if (maxNarrow <= 0 || minWide < maxNarrow * 1.45 || sorted[8] > minWide * 2.4) return -1;
  const split = 0.5 * (maxNarrow + minWide);
  let mask = 0;
  for (let i = 0; i < 9; i += 1) {
    if (slice[i] > split) mask |= 1 << (8 - i);
  }
  return CODE39_MAP.has(mask) ? mask : -1;
}

function scanCode39InRuns(runs: readonly number[], found: Set<string>): void {
  const maxStart = runs.length - 39;
  for (let startIdx = 1; startIdx <= maxStart; startIdx += 2) {
    if (matchCode39NarrowWideMask(runs, startIdx) !== CODE39_STAR_MASK) continue;
    let sum9 = 0;
    for (let k = 0; k < 9; k += 1) sum9 += runs[startIdx + k];
    const avgNarrow = sum9 / 13.5;
    if (runs[startIdx - 1] < avgNarrow * 4.5) continue;

    let chars = '';
    let cursor = startIdx + 10;
    while (cursor + 8 < runs.length && chars.length < 40) {
      const mask = matchCode39NarrowWideMask(runs, cursor);
      if (mask < 0) break;
      const ch = CODE39_MAP.get(mask)!;
      if (ch === '*') {
        if (chars.length >= 8 && runs[cursor + 9] >= avgNarrow * 4.0) {
          found.add(chars);
          startIdx = cursor + 8;
        }
        break;
      }
      chars += ch;
      cursor += 10;
    }
  }
}

function sampleAngledLine(
  buf: GrayscaleBuffer,
  cx: number,
  cy: number,
  cosA: number,
  sinA: number,
): Float32Array {
  const { data, width, height } = buf;
  const maxHalf = Math.hypot(width, height) * 0.52;
  const step = 0.85;
  const halfSteps = Math.floor(maxHalf / step);
  const nx = Math.round(-sinA);
  const ny = Math.round(cosA);

  let tMin = -halfSteps;
  let tMax = halfSteps;
  while (tMin <= tMax) {
    const x = cx + tMin * step * cosA;
    const y = cy + tMin * step * sinA;
    if (x >= 1 && x < width - 1 && y >= 1 && y < height - 1) break;
    tMin += 1;
  }
  while (tMax >= tMin) {
    const x = cx + tMax * step * cosA;
    const y = cy + tMax * step * sinA;
    if (x >= 1 && x < width - 1 && y >= 1 && y < height - 1) break;
    tMax -= 1;
  }

  const len = tMax - tMin + 1;
  if (len < 48) return new Float32Array(0);

  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = (tMin + i) * step;
    const xi = Math.round(cx + t * cosA);
    const yi = Math.round(cy + t * sinA);
    const c = data[yi * width + xi];
    const p1 = data[Math.min(height - 1, Math.max(0, yi - ny)) * width + Math.min(width - 1, Math.max(0, xi - nx))];
    const p2 = data[Math.min(height - 1, Math.max(0, yi + ny)) * width + Math.min(width - 1, Math.max(0, xi + nx))];
    out[i] = (p1 + 2 * c + p2) * 0.25;
  }
  return out;
}

function decodeLineAcrossBlockSizes(
  line: Float32Array,
  blockSizes: readonly number[],
  found: Set<string>,
): void {
  for (const bs of blockSizes) {
    const runs = extractSubpixelRuns(line, bs);
    if (runs.length < 21) continue;
    scanCode128InRuns(runs, found);
    scanCode39InRuns(runs, found);
    const reversed = runs.slice().reverse();
    scanCode128InRuns(reversed, found);
    scanCode39InRuns(reversed, found);
  }
}

/**
 * Decodes 1D shipping barcodes (`Code 128` / `GS1-128` and `Code 39`) from a grayscale buffer
 * across horizontal, vertical, upside-down, and tilted orientations.
 */
export function decode1dBarcodesFromGrayscale(
  buf: GrayscaleBuffer,
  mode: 'frame' | 'photo' = 'photo',
): string[] {
  if (buf.width < 48 || buf.height < 16) return [];

  const anglesDeg =
    mode === 'frame'
      ? [0, -8, 8, 90]
      : [0, 90, -12, 12, -24, 24, -38, 38];
  const linesPerAngle = mode === 'frame' ? 22 : 38;
  const blockSizes = mode === 'frame' ? [20, 48] : [16, 44];
  const found = new Set<string>();

  for (const deg of anglesDeg) {
    const rad = (deg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const perpX = -sinA;
    const perpY = cosA;
    const span = Math.abs(perpX) * buf.width + Math.abs(perpY) * buf.height;

    for (let s = 1; s <= linesPerAngle; s += 1) {
      const frac = s / (linesPerAngle + 1) - 0.5;
      const cx = buf.width * 0.5 + perpX * span * frac;
      const cy = buf.height * 0.5 + perpY * span * frac;
      const line = sampleAngledLine(buf, cx, cy, cosA, sinA);
      if (line.length >= 48) {
        decodeLineAcrossBlockSizes(line, blockSizes, found);
      }
    }
  }

  return Array.from(found);
}
