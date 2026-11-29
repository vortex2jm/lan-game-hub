/**
 * Lightweight QR Code generator (ISO/IEC 18004) in plain TypeScript (Byte Mode, ECC Level L).
 * Supports URLs up to ~130 characters (Versions 1 to 6), enough for LAN room links.
 */

interface VersionInfo {
  version: number;
  size: number;
  totalDataBytes: number;
  ecBytesPerBlock: number;
  alignmentPatterns: number[];
}

// Tables for ECC Level L (7% recovery): a single block in versions 1 to 5 (2 blocks in v6)
const VERSIONS: VersionInfo[] = [
  { version: 1, size: 21, totalDataBytes: 19, ecBytesPerBlock: 7, alignmentPatterns: [] },
  { version: 2, size: 25, totalDataBytes: 34, ecBytesPerBlock: 10, alignmentPatterns: [6, 18] },
  { version: 3, size: 29, totalDataBytes: 55, ecBytesPerBlock: 15, alignmentPatterns: [6, 22] },
  { version: 4, size: 33, totalDataBytes: 80, ecBytesPerBlock: 20, alignmentPatterns: [6, 26] },
  { version: 5, size: 37, totalDataBytes: 108, ecBytesPerBlock: 26, alignmentPatterns: [6, 30] },
];

// Galois Field GF(256) arithmetic with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function getGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function computeReedSolomon(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = getGeneratorPoly(ecLen);
  const msg = new Uint8Array(data.length + ecLen);
  msg.set(data, 0);

  for (let i = 0; i < data.length; i++) {
    const coef = msg[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        msg[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return msg.slice(data.length);
}

function encodeDataBytes(text: string): { versionInfo: VersionInfo; codewords: Uint8Array } {
  const utf8 = new TextEncoder().encode(text);
  // 4 mode bits (0100 = Byte) + 8 length bits + data + 4 terminator bits
  const neededBytes = Math.ceil((4 + 8 + utf8.length * 8 + 4) / 8);

  const versionInfo =
    VERSIONS.find((v) => v.totalDataBytes >= neededBytes) ?? VERSIONS[VERSIONS.length - 1];

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  // Mode indicator: Byte mode (0100)
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for versions 1-9 in Byte mode)
  pushBits(utf8.length, 8);
  // Payload
  for (const byte of utf8) {
    pushBits(byte, 8);
  }

  // Terminator (up to 4 zero bits)
  const maxDataBits = versionInfo.totalDataBytes * 8;
  const terminatorLen = Math.min(4, maxDataBits - bits.length);
  pushBits(0, terminatorLen);

  // Align to the next byte
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  // Fill with alternating pad bytes (0xEC, 0x11)
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < maxDataBits) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx++;
  }

  const dataBytes = new Uint8Array(versionInfo.totalDataBytes);
  for (let i = 0; i < versionInfo.totalDataBytes; i++) {
    let b = 0;
    for (let bit = 0; bit < 8; bit++) {
      b = (b << 1) | bits[i * 8 + bit];
    }
    dataBytes[i] = b;
  }

  const ecBytes = computeReedSolomon(dataBytes, versionInfo.ecBytesPerBlock);
  const codewords = new Uint8Array(dataBytes.length + ecBytes.length);
  codewords.set(dataBytes, 0);
  codewords.set(ecBytes, dataBytes.length);

  return { versionInfo, codewords };
}

export function generateQrMatrix(text: string): boolean[][] {
  const { versionInfo, codewords } = encodeDataBytes(text);
  const size = versionInfo.size;

  const modules: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setFunctionModule = (r: number, c: number, dark: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      modules[r][c] = dark;
      isFunction[r][c] = true;
    }
  };

  // Finder patterns (7x7 + white separators)
  const drawFinderPattern = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && (dc === 0 || dc === 6);
        const inTopBottom = dc >= 0 && dc <= 6 && (dr === 0 || dr === 6);
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunctionModule(r, c, inOuter || inTopBottom || inCenter);
      }
    }
  };

  drawFinderPattern(0, 0);
  drawFinderPattern(0, size - 7);
  drawFinderPattern(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    setFunctionModule(6, i, dark);
    setFunctionModule(i, 6, dark);
  }

  // Alignment patterns (versions >= 2)
  const align = versionInfo.alignmentPatterns;
  for (const r of align) {
    for (const c of align) {
      // Skip if it overlaps the 3 finder patterns
      if (
        (r < 9 && c < 9) ||
        (r < 9 && c > size - 10) ||
        (r > size - 10 && c < 9)
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const isBorder = Math.abs(dr) === 2 || Math.abs(dc) === 2;
          const isDot = dr === 0 && dc === 0;
          setFunctionModule(r + dr, c + dc, isBorder || isDot);
        }
      }
    }
  }

  // Fixed dark module
  setFunctionModule(4 * versionInfo.version + 9, 8, true);

  // Reserve Format Information areas
  for (let i = 0; i <= 8; i++) {
    if (!isFunction[8][i]) setFunctionModule(8, i, false);
    if (!isFunction[i][8]) setFunctionModule(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    if (!isFunction[8][size - 1 - i]) setFunctionModule(8, size - 1 - i, false);
    if (!isFunction[size - 1 - i][8]) setFunctionModule(size - 1 - i, 8, false);
  }

  // Place data bits in a 2-column zigzag from right to left
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // Skip the vertical timing pattern column
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFunction[r][c]) {
          let dark = false;
          if (bitIdx < totalBits) {
            const byte = codewords[bitIdx >> 3];
            dark = ((byte >> (7 - (bitIdx & 7))) & 1) !== 0;
            bitIdx++;
          }
          // Apply mask 0: (r + c) % 2 === 0
          if ((r + c) % 2 === 0) {
            dark = !dark;
          }
          modules[r][c] = dark;
        }
      }
    }
    upward = !upward;
  }

  // Write Format Information for ECC Level L (01) + Mask 0 (000) -> 0x77c4 (111011111000100)
  // Bit 14 (MSB) down to Bit 0 (LSB) per ISO/IEC 18004 Section 7.9
  const formatBits = 0x77c4;
  const getFormatBit = (bitIndexFromLsb: number) => ((formatBits >> bitIndexFromLsb) & 1) !== 0;

  // Top-left horizontal (columns 0..5, 7, 8 on row 8) gets bits 14..7
  for (let i = 0; i <= 5; i++) modules[8][i] = getFormatBit(14 - i);
  modules[8][7] = getFormatBit(8);
  modules[8][8] = getFormatBit(7);
  // Top-left vertical (rows 7, 5..0 on column 8) gets bits 6..0
  modules[7][8] = getFormatBit(6);
  for (let i = 0; i <= 5; i++) modules[5 - i][8] = getFormatBit(5 - i);

  // Bottom-left vertical (column 8, rows size-1 .. size-7) gets bits 14..8
  for (let i = 0; i < 7; i++) modules[size - 1 - i][8] = getFormatBit(14 - i);
  // Top-right horizontal (row 8, columns size-8 .. size-1) gets bits 7..0
  for (let i = 0; i < 8; i++) modules[8][size - 8 + i] = getFormatBit(7 - i);

  return modules;
}
