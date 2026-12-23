// Per-pixel loops over RGBA8 buffers. These are the hot paths CONTRIBUTING
// allows to be plain code. Each pixel moves as one 32-bit word: the bytes are
// read and written back unchanged, so the platform's endianness never shows.

type Rgba = readonly [number, number, number, number];

// A word view of the pixels; a buffer at an unaligned offset is copied once.
const words = (data: Uint8Array): Uint32Array =>
  data.byteOffset % 4 === 0
    ? new Uint32Array(data.buffer, data.byteOffset, data.length >> 2)
    : new Uint32Array(data.slice().buffer);

interface Output {
  readonly bytes: Uint8Array;
  readonly words: Uint32Array;
}

const output = (pixels: number): Output => {
  const bytes = new Uint8Array(pixels * 4);
  return { bytes, words: new Uint32Array(bytes.buffer) };
};

const pack = (rgba: Rgba): number => new Uint32Array(Uint8Array.from(rgba).buffer)[0] ?? 0;

export const fill = (width: number, height: number, rgba: Rgba): Uint8Array => {
  const out = output(width * height);
  out.words.fill(pack(rgba));
  return out.bytes;
};

export const crop = (
  data: Uint8Array,
  stride: number,
  x: number,
  y: number,
  width: number,
  height: number,
): Uint8Array => {
  const out = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * stride + x) * 4;
    out.set(data.subarray(start, start + width * 4), row * width * 4);
  }
  return out;
};

// A half turn reverses the pixel order.
const reverse = (src: Uint32Array, dst: Uint32Array): void => {
  const last = dst.length - 1;
  for (let i = 0; i <= last; i++) {
    dst[last - i] = src[i] ?? 0;
  }
};

// Output rows are `height` pixels wide. Source (x, y) goes to (height - 1 - y, x)
// clockwise and to (y, width - 1 - x) anticlockwise.
const quarter = (
  src: Uint32Array,
  dst: Uint32Array,
  width: number,
  height: number,
  clockwise: boolean,
): void => {
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const column = clockwise ? height - 1 - y : y;
    const first = clockwise ? 0 : width - 1;
    const step = clockwise ? height : -height;
    for (let x = 0; x < width; x++) {
      dst[first * height + x * step + column] = src[row + x] ?? 0;
    }
  }
};

export const rotate = (
  data: Uint8Array,
  width: number,
  height: number,
  degrees: 90 | 180 | 270,
): Uint8Array => {
  const src = words(data);
  const out = output(width * height);
  if (degrees === 180) {
    reverse(src, out.words);
  } else {
    quarter(src, out.words, width, height, degrees === 90);
  }
  return out.bytes;
};

export const flip = (
  data: Uint8Array,
  width: number,
  height: number,
  axis: "horizontal" | "vertical",
): Uint8Array => {
  if (axis === "vertical") {
    const out = new Uint8Array(width * height * 4);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y++) {
      out.set(data.subarray(y * rowBytes, (y + 1) * rowBytes), (height - 1 - y) * rowBytes);
    }
    return out;
  }
  const src = words(data);
  const out = output(width * height);
  const dst = out.words;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const end = row + width - 1;
    for (let x = 0; x < width; x++) {
      dst[end - x] = src[row + x] ?? 0;
    }
  }
  return out.bytes;
};

export const pad = (
  data: Uint8Array,
  width: number,
  height: number,
  left: number,
  top: number,
  outWidth: number,
  outHeight: number,
  background: Rgba,
): Uint8Array => {
  const out = fill(outWidth, outHeight, background);
  for (let y = 0; y < height; y++) {
    out.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((top + y) * outWidth + left) * 4);
  }
  return out;
};

export const resizeNearest = (
  data: Uint8Array,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): Uint8Array => {
  const src = words(data);
  const out = output(outWidth * outHeight);
  const dst = out.words;
  // Sample at pixel centres, as libvips does; the source column depends only on x.
  const columns = new Uint32Array(outWidth);
  for (let x = 0; x < outWidth; x++) {
    columns[x] = Math.min(width - 1, Math.floor(((x + 0.5) * width) / outWidth));
  }
  for (let y = 0; y < outHeight; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / outHeight));
    const from = sy * width;
    const to = y * outWidth;
    for (let x = 0; x < outWidth; x++) {
      dst[to + x] = src[from + (columns[x] ?? 0)] ?? 0;
    }
  }
  return out.bytes;
};

// --- ThumbHash ---------------------------------------------------------------

/**
 * Area-average resample: each output pixel averages the source pixels that fall
 * into it, with the colours weighted by alpha, so the result keeps straight
 * alpha (a fully transparent area becomes transparent black).
 */
export const resizeAverage = (
  data: Uint8Array,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): Uint8Array => {
  const out = new Uint8Array(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) {
    const y0 = Math.floor((y * height) / outHeight);
    const y1 = Math.max(y0 + 1, Math.ceil(((y + 1) * height) / outHeight));
    for (let x = 0; x < outWidth; x++) {
      const x0 = Math.floor((x * width) / outWidth);
      const x1 = Math.max(x0 + 1, Math.ceil(((x + 1) * width) / outWidth));
      const o = (y * outWidth + x) * 4;
      const [r, g, b, a] = averageArea(data, width, x0, x1, y0, y1);
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = a;
    }
  }
  return out;
};

// The alpha-weighted average of the source pixels in [x0, x1) x [y0, y1).
const averageArea = (
  data: Uint8Array,
  width: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
): Rgba => {
  let sumA = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let sy = y0; sy < y1; sy++) {
    for (let sx = x0; sx < x1; sx++) {
      const i = (sy * width + sx) * 4;
      const a = (data[i + 3] ?? 0) / 255;
      sumA += a;
      sumR += a * (data[i] ?? 0);
      sumG += a * (data[i + 1] ?? 0);
      sumB += a * (data[i + 2] ?? 0);
    }
  }
  const count = (x1 - x0) * (y1 - y0);
  const alpha = Math.round((sumA / count) * 255);
  return sumA > 0
    ? [Math.round(sumR / sumA), Math.round(sumG / sumA), Math.round(sumB / sumA), alpha]
    : [0, 0, 0, alpha];
};

interface ThumbHashHeader {
  readonly lDc: number;
  readonly pDc: number;
  readonly qDc: number;
  readonly lScale: number;
  readonly hasAlpha: boolean;
  readonly pScale: number;
  readonly qScale: number;
  // Clamped to >= 3, as the decoder uses them for the DCT.
  readonly lx: number;
  readonly ly: number;
  readonly aDc: number;
  readonly aScale: number;
  // The aspect ratio as stored, without the decoder's clamp.
  readonly ratio: number;
}

// The luminance grid dimensions as stored in the header, before the decoder's clamp.
const storedGrid = (header16: number, hasAlpha: boolean, isLandscape: boolean): [number, number] =>
  isLandscape ? [hasAlpha ? 5 : 7, header16 & 7] : [header16 & 7, hasAlpha ? 5 : 7];

// Reads the five header bytes. The caller checks the hash is at least that long.
const thumbHashHeader = (hash: Uint8Array): ThumbHashHeader => {
  const header24 = (hash[0] ?? 0) | ((hash[1] ?? 0) << 8) | ((hash[2] ?? 0) << 16);
  const header16 = (hash[3] ?? 0) | ((hash[4] ?? 0) << 8);
  const hasAlpha = header24 >> 23;
  const isLandscape = header16 >> 15;
  const [rawLx, rawLy] = storedGrid(header16, hasAlpha !== 0, isLandscape !== 0);
  return {
    lDc: (header24 & 63) / 63,
    pDc: ((header24 >> 6) & 63) / 31.5 - 1,
    qDc: ((header24 >> 12) & 63) / 31.5 - 1,
    lScale: ((header24 >> 18) & 31) / 31,
    hasAlpha: hasAlpha !== 0,
    pScale: ((header16 >> 3) & 63) / 63,
    qScale: ((header16 >> 9) & 63) / 63,
    lx: Math.max(3, rawLx),
    ly: Math.max(3, rawLy),
    aDc: hasAlpha !== 0 ? ((hash[5] ?? 0) & 15) / 15 : 1,
    aScale: ((hash[5] ?? 0) >> 4) / 15,
    ratio: rawLx / rawLy,
  };
};

// Iterates a channel's DCT grid, the DC term (0, 0) included or not.
const dctGrid = (
  nx: number,
  ny: number,
  includeDc: boolean,
  f: (cx: number, cy: number) => void,
): void => {
  for (let cy = 0; cy < ny; cy++) {
    for (let cx = cy > 0 || includeDc ? 0 : 1; cx * ny < nx * (ny - cy); cx++) {
      f(cx, cy);
    }
  }
};

// The number of AC coefficients a channel of the given DCT size carries.
const acTerms = (nx: number, ny: number): number => {
  let count = 0;
  dctGrid(nx, ny, false, () => {
    count++;
  });
  return count;
};

/** The exact number of bytes a hash with this header needs. The hash must be at least 5 bytes. */
export const thumbHashSize = (hash: Uint8Array): number => {
  const header = thumbHashHeader(hash);
  const total =
    acTerms(header.lx, header.ly) +
    acTerms(3, 3) +
    acTerms(3, 3) +
    (header.hasAlpha ? acTerms(5, 5) : 0);
  return (header.hasAlpha ? 6 : 5) + Math.ceil(total / 2);
};

/** The approximate aspect ratio (width / height) as stored in the header. */
export const thumbHashAspectRatio = (hash: Uint8Array): number => thumbHashHeader(hash).ratio;

/** An `[r, g, b, a]` colour with channels in `[0, 1]`. */
type Rgba01 = readonly [number, number, number, number];

const clamp01 = (c: number): number => Math.max(0, Math.min(1, c));

/** The average colour as `[r, g, b, a]` in `[0, 1]`, clamped to gamut. */
export const thumbHashAverage = (hash: Uint8Array): Rgba01 => {
  const { lDc, pDc, qDc, hasAlpha, aDc } = thumbHashHeader(hash);
  const b = lDc - (2 / 3) * pDc;
  const r = (3 * lDc - b + qDc) / 2;
  const g = r - qDc;
  return [clamp01(r), clamp01(g), clamp01(b), hasAlpha ? aDc : 1];
};

/** An `[r, g, b, a]` colour in 0..255 units. */
type Rgba255 = [number, number, number, number];

// The alpha-weighted average colour: RGB divided by the total alpha, in 0..255 units.
const averageRgba = (data: Uint8Array, pixels: number): Rgba255 => {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let i = 0, j = 0; i < pixels; i++, j += 4) {
    const alpha = (data[j + 3] ?? 0) / 255;
    r += (alpha / 255) * (data[j] ?? 0);
    g += (alpha / 255) * (data[j + 1] ?? 0);
    b += (alpha / 255) * (data[j + 2] ?? 0);
    a += alpha;
  }
  return a > 0 ? [r / a, g / a, b / a, a] : [r, g, b, a];
};

/** An image's LPQA channels: luminance, yellow-blue, red-green, alpha. */
interface Lpqa {
  readonly l: Array<number>;
  readonly p: Array<number>;
  readonly q: Array<number>;
  readonly a: Array<number>;
}

// Each pixel composited atop the average colour, converted to LPQA channels.
const toLpqa = (
  data: Uint8Array,
  width: number,
  height: number,
  avgR: number,
  avgG: number,
  avgB: number,
): Lpqa => {
  const pixels = width * height;
  const l: Array<number> = [];
  const p: Array<number> = [];
  const q: Array<number> = [];
  const a: Array<number> = [];
  for (let i = 0, j = 0; i < pixels; i++, j += 4) {
    const alpha = (data[j + 3] ?? 0) / 255;
    const r = avgR * (1 - alpha) + (alpha / 255) * (data[j] ?? 0);
    const g = avgG * (1 - alpha) + (alpha / 255) * (data[j + 1] ?? 0);
    const b = avgB * (1 - alpha) + (alpha / 255) * (data[j + 2] ?? 0);
    l[i] = (r + g + b) / 3;
    p[i] = (r + g) / 2 - b;
    q[i] = r - g;
    a[i] = alpha;
  }
  return { l, p, q, a };
};

// The DCT coefficient of a channel at grid position (cx, cy).
const dctCoefficient = (
  channel: ReadonlyArray<number>,
  width: number,
  height: number,
  cx: number,
  cy: number,
  fx: Array<number>,
): number => {
  let f = 0;
  for (let x = 0; x < width; x++) {
    fx[x] = Math.cos((Math.PI / width) * cx * (x + 0.5));
  }
  for (let y = 0; y < height; y++) {
    const fy = Math.cos((Math.PI / height) * cy * (y + 0.5));
    for (let x = 0; x < width; x++) {
      f += (channel[x + y * width] ?? 0) * (fx[x] ?? 0) * fy;
    }
  }
  return f / (width * height);
};

// A channel's DC term, normalized AC terms and AC scale.
const encodeChannel = (
  channel: ReadonlyArray<number>,
  nx: number,
  ny: number,
  width: number,
  height: number,
): [number, Array<number>, number] => {
  let dc = 0;
  const ac: Array<number> = [];
  let scale = 0;
  const fx: Array<number> = [];
  dctGrid(nx, ny, true, (cx, cy) => {
    const f = dctCoefficient(channel, width, height, cx, cy, fx);
    if (cx !== 0 || cy !== 0) {
      ac.push(f);
      scale = Math.max(scale, Math.abs(f));
    } else {
      dc = f;
    }
  });
  if (scale) {
    for (let i = 0; i < ac.length; i++) {
      ac[i] = 0.5 + (0.5 / scale) * (ac[i] ?? 0);
    }
  }
  return [dc, ac, scale];
};

export const thumbHashEncode = (data: Uint8Array, width: number, height: number): Uint8Array => {
  const [avgR, avgG, avgB, avgA] = averageRgba(data, width * height);
  const hasAlpha = avgA < width * height;
  const lLimit = hasAlpha ? 5 : 7; // Use fewer luminance bits if there's alpha
  const lx = Math.max(1, Math.round((lLimit * width) / Math.max(width, height)));
  const ly = Math.max(1, Math.round((lLimit * height) / Math.max(width, height)));
  const { l, p, q, a } = toLpqa(data, width, height, avgR, avgG, avgB);
  const [lDc, lAc, lScale] = encodeChannel(l, Math.max(3, lx), Math.max(3, ly), width, height);
  const [pDc, pAc, pScale] = encodeChannel(p, 3, 3, width, height);
  const [qDc, qAc, qScale] = encodeChannel(q, 3, 3, width, height);
  const [aDc, aAc, aScale] = hasAlpha ? encodeChannel(a, 5, 5, width, height) : [1, [], 0];

  // Write the constants
  const isLandscape = width > height;
  const header24 =
    Math.round(63 * lDc) |
    (Math.round(31.5 + 31.5 * pDc) << 6) |
    (Math.round(31.5 + 31.5 * qDc) << 12) |
    (Math.round(31 * lScale) << 18) |
    ((hasAlpha ? 1 : 0) << 23);
  const header16 =
    (isLandscape ? ly : lx) |
    (Math.round(63 * pScale) << 3) |
    (Math.round(63 * qScale) << 9) |
    ((isLandscape ? 1 : 0) << 15);
  const hash: Array<number> = [
    header24 & 255,
    (header24 >> 8) & 255,
    header24 >> 16,
    header16 & 255,
    header16 >> 8,
  ];
  const acStart = hasAlpha ? 6 : 5;
  if (hasAlpha) {
    hash.push(Math.round(15 * aDc) | (Math.round(15 * aScale) << 4));
  }

  // Write the varying factors
  let acIndex = 0;
  const channels = hasAlpha ? [lAc, pAc, qAc, aAc] : [lAc, pAc, qAc];
  for (const channel of channels) {
    for (const f of channel) {
      const at = acStart + (acIndex >> 1);
      hash[at] = (hash[at] ?? 0) | (Math.round(15 * f) << ((acIndex++ & 1) << 2));
    }
  }
  return Uint8Array.from(hash);
};

export interface ThumbHashImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

interface AcReader {
  index: number;
}

// Reads a channel's AC coefficients from the hash, advancing the shared index.
const decodeChannel = (
  hash: Uint8Array,
  reader: AcReader,
  acStart: number,
  nx: number,
  ny: number,
  scale: number,
): Array<number> => {
  const ac: Array<number> = [];
  dctGrid(nx, ny, false, () => {
    const at = acStart + (reader.index >> 1);
    ac.push(((((hash[at] ?? 0) >> ((reader.index++ & 1) << 2)) & 15) / 7.5 - 1) * scale);
  });
  return ac;
};

// Sums a channel's AC terms over its coefficient triangle. Luminance and
// alpha accumulate as (ac * fx) * fy2; chroma as ac * (fx * fy2).
const acSum = (
  ac: ReadonlyArray<number>,
  fx: ReadonlyArray<number>,
  fy: ReadonlyArray<number>,
  nx: number,
  ny: number,
  chroma: boolean,
): number => {
  let sum = 0;
  let j = 0;
  dctGrid(nx, ny, false, (cx, cy) => {
    const fy2 = (fy[cy] ?? 0) * 2;
    sum += chroma ? (ac[j++] ?? 0) * ((fx[cx] ?? 0) * fy2) : (ac[j++] ?? 0) * (fx[cx] ?? 0) * fy2;
  });
  return sum;
};

interface Channels {
  readonly l: ReadonlyArray<number>;
  readonly p: ReadonlyArray<number>;
  readonly q: ReadonlyArray<number>;
  readonly a: ReadonlyArray<number>;
}

// One output pixel's LPQA values at (x, y), from the precomputed coefficients.
const pixelLpqa = (
  header: ThumbHashHeader,
  channels: Channels,
  fx: Array<number>,
  fy: Array<number>,
  x: number,
  y: number,
  width: number,
  height: number,
): readonly [number, number, number, number] => {
  for (let cx = 0, n = Math.max(header.lx, header.hasAlpha ? 5 : 3); cx < n; cx++) {
    fx[cx] = Math.cos((Math.PI / width) * (x + 0.5) * cx);
  }
  for (let cy = 0, n = Math.max(header.ly, header.hasAlpha ? 5 : 3); cy < n; cy++) {
    fy[cy] = Math.cos((Math.PI / height) * (y + 0.5) * cy);
  }
  const l = header.lDc + acSum(channels.l, fx, fy, header.lx, header.ly, false);
  const p = header.pDc + acSum(channels.p, fx, fy, 3, 3, true);
  const q = header.qDc + acSum(channels.q, fx, fy, 3, 3, true);
  const a = header.hasAlpha ? header.aDc + acSum(channels.a, fx, fy, 5, 5, false) : header.aDc;
  return [l, p, q, a];
};

export const thumbHashDecode = (hash: Uint8Array): ThumbHashImage => {
  const header = thumbHashHeader(hash);
  const w = Math.round(header.ratio > 1 ? 32 : 32 * header.ratio);
  const h = Math.round(header.ratio > 1 ? 32 / header.ratio : 32);
  // A malformed header can store a zero grid dimension, which makes the ratio
  // infinite; hand back an empty image so the caller reports a bad hash.
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) {
    return { width: 0, height: 0, data: new Uint8Array(0) };
  }
  // Read the varying factors (boost saturation by 1.25x to compensate for quantization)
  const acStart = header.hasAlpha ? 6 : 5;
  const reader: AcReader = { index: 0 };
  const channels: Channels = {
    l: decodeChannel(hash, reader, acStart, header.lx, header.ly, header.lScale),
    p: decodeChannel(hash, reader, acStart, 3, 3, header.pScale * 1.25),
    q: decodeChannel(hash, reader, acStart, 3, 3, header.qScale * 1.25),
    a: header.hasAlpha ? decodeChannel(hash, reader, acStart, 5, 5, header.aScale) : [],
  };
  const data = new Uint8Array(w * h * 4);
  const fx: Array<number> = [];
  const fy: Array<number> = [];
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const [l, p, q, a] = pixelLpqa(header, channels, fx, fy, x, y, w, h);
      const b = l - (2 / 3) * p;
      const r = (3 * l - b + q) / 2;
      const g = r - q;
      data[i] = Math.max(0, 255 * Math.min(1, r));
      data[i + 1] = Math.max(0, 255 * Math.min(1, g));
      data[i + 2] = Math.max(0, 255 * Math.min(1, b));
      data[i + 3] = Math.max(0, 255 * Math.min(1, a));
    }
  }
  return { width: w, height: h, data };
};

// Premultiplied RGBA to straight alpha, in place.
export const unpremultiply = (data: Uint8Array): Uint8Array => {
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] ?? 0;
    if (alpha !== 0 && alpha !== 255) {
      for (let c = i; c < i + 3; c++) {
        data[c] = Math.min(255, Math.round(((data[c] ?? 0) * 255) / alpha));
      }
    }
  }
  return data;
};

/** A 3×3 matrix, row by row. */
export type ColourMatrix = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

// sRGB bytes by linear light. Fine enough that the steepest part of the curve,
// near black, is off by less than a quarter of a level.
const ENCODE_STEPS = 16_384;
const encodeSrgb = Uint8Array.from({ length: ENCODE_STEPS + 1 }, (_, i) => {
  const c = i / ENCODE_STEPS;
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
});

const toSrgbByte = (linear: number): number =>
  encodeSrgb[Math.round(Math.min(1, Math.max(0, linear)) * ENCODE_STEPS)] ?? 0;

/**
 * Converts RGBA pixels in place to sRGB: `curves` give the linear light of each
 * byte value, by channel, and `matrix` takes linear light to linear sRGB. Alpha
 * is kept.
 */
export const convertColours = (
  rgba: Uint8Array,
  curves: readonly [Float64Array, Float64Array, Float64Array],
  matrix: ColourMatrix,
): void => {
  const [red, green, blue] = curves;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = red[rgba[i] ?? 0] ?? 0;
    const g = green[rgba[i + 1] ?? 0] ?? 0;
    const b = blue[rgba[i + 2] ?? 0] ?? 0;
    rgba[i] = toSrgbByte(matrix[0] * r + matrix[1] * g + matrix[2] * b);
    rgba[i + 1] = toSrgbByte(matrix[3] * r + matrix[4] * g + matrix[5] * b);
    rgba[i + 2] = toSrgbByte(matrix[6] * r + matrix[7] * g + matrix[8] * b);
  }
};
