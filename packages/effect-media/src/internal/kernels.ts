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
  xValue: number,
  yValue: number,
  width: number,
  height: number,
): Uint8Array => {
  const out = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((yValue + row) * stride + xValue) * 4;
    out.set(data.subarray(start, start + width * 4), row * width * 4);
  }
  return out;
};

// A half turn reverses the pixel order.
const reverse = (src: Uint32Array, dst: Uint32Array): void => {
  const last = dst.length - 1;
  for (let index = 0; index <= last; index++) {
    dst[last - index] = src[index] ?? 0;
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
  for (let yValue = 0; yValue < height; yValue++) {
    const row = yValue * width;
    const column = clockwise ? height - 1 - yValue : yValue;
    const first = clockwise ? 0 : width - 1;
    const step = clockwise ? height : -height;
    for (let xValue = 0; xValue < width; xValue++) {
      dst[first * height + xValue * step + column] = src[row + xValue] ?? 0;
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
    for (let yValue = 0; yValue < height; yValue++) {
      out.set(
        data.subarray(yValue * rowBytes, (yValue + 1) * rowBytes),
        (height - 1 - yValue) * rowBytes,
      );
    }
    return out;
  }
  const src = words(data);
  const out = output(width * height);
  const dst = out.words;
  for (let yValue = 0; yValue < height; yValue++) {
    const row = yValue * width;
    const end = row + width - 1;
    for (let xValue = 0; xValue < width; xValue++) {
      dst[end - xValue] = src[row + xValue] ?? 0;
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
  for (let yValue = 0; yValue < height; yValue++) {
    out.set(
      data.subarray(yValue * width * 4, (yValue + 1) * width * 4),
      ((top + yValue) * outWidth + left) * 4,
    );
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
  for (let xValue = 0; xValue < outWidth; xValue++) {
    columns[xValue] = Math.min(width - 1, Math.floor(((xValue + 0.5) * width) / outWidth));
  }
  for (let yValue = 0; yValue < outHeight; yValue++) {
    const sy = Math.min(height - 1, Math.floor(((yValue + 0.5) * height) / outHeight));
    const from = sy * width;
    const to = yValue * outWidth;
    for (let xValue = 0; xValue < outWidth; xValue++) {
      dst[to + xValue] = src[from + (columns[xValue] ?? 0)] ?? 0;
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
  for (let yValue = 0; yValue < outHeight; yValue++) {
    const y0 = Math.floor((yValue * height) / outHeight);
    const y1 = Math.max(y0 + 1, Math.ceil(((yValue + 1) * height) / outHeight));
    for (let xValue = 0; xValue < outWidth; xValue++) {
      const x0 = Math.floor((xValue * width) / outWidth);
      const x1 = Math.max(x0 + 1, Math.ceil(((xValue + 1) * width) / outWidth));
      const product = (yValue * outWidth + xValue) * 4;
      const [radius, gain, second, first] = averageArea(data, width, x0, x1, y0, y1);
      out[product] = radius;
      out[product + 1] = gain;
      out[product + 2] = second;
      out[product + 3] = first;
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
      const product = (sy * width + sx) * 4;
      const quotient = (data[product + 3] ?? 0) / 255;
      sumA += quotient;
      sumR += quotient * (data[product] ?? 0);
      sumG += quotient * (data[product + 1] ?? 0);
      sumB += quotient * (data[product + 2] ?? 0);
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
  transform: (cx: number, cy: number) => void,
): void => {
  for (let cy = 0; cy < ny; cy++) {
    for (let cx = cy > 0 || includeDc ? 0 : 1; cx * ny < nx * (ny - cy); cx++) {
      transform(cx, cy);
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

const clamp01 = (code: number): number => Math.max(0, Math.min(1, code));

/** The average colour as `[r, g, b, a]` in `[0, 1]`, clamped to gamut. */
export const thumbHashAverage = (hash: Uint8Array): Rgba01 => {
  const { lDc, pDc, qDc, hasAlpha, aDc } = thumbHashHeader(hash);
  const firstDifference = lDc - (2 / 3) * pDc;
  const quotient = (3 * lDc - firstDifference + qDc) / 2;
  const secondDifference = quotient - qDc;
  return [
    clamp01(quotient),
    clamp01(secondDifference),
    clamp01(firstDifference),
    hasAlpha ? aDc : 1,
  ];
};

/** An `[r, g, b, a]` colour in 0..255 units. */
type Rgba255 = [number, number, number, number];

// The alpha-weighted average colour: RGB divided by the total alpha, in 0..255 units.
const averageRgba = (data: Uint8Array, pixels: number): Rgba255 => {
  let radius = 0;
  let gain = 0;
  let second = 0;
  let first = 0;
  for (let index = 0, innerIndex = 0; index < pixels; index++, innerIndex += 4) {
    const alpha = (data[innerIndex + 3] ?? 0) / 255;
    radius += (alpha / 255) * (data[innerIndex] ?? 0);
    gain += (alpha / 255) * (data[innerIndex + 1] ?? 0);
    second += (alpha / 255) * (data[innerIndex + 2] ?? 0);
    first += alpha;
  }
  return first > 0
    ? [radius / first, gain / first, second / first, first]
    : [radius, gain, second, first];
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
  const length: Array<number> = [];
  const point: Array<number> = [];
  const quotient: Array<number> = [];
  const amount: Array<number> = [];
  for (let index = 0, innerIndex = 0; index < pixels; index++, innerIndex += 4) {
    const alpha = (data[innerIndex + 3] ?? 0) / 255;
    const firstSum = avgR * (1 - alpha) + (alpha / 255) * (data[innerIndex] ?? 0);
    const secondSum = avgG * (1 - alpha) + (alpha / 255) * (data[innerIndex + 1] ?? 0);
    const thirdSum = avgB * (1 - alpha) + (alpha / 255) * (data[innerIndex + 2] ?? 0);
    length[index] = (firstSum + secondSum + thirdSum) / 3;
    point[index] = (firstSum + secondSum) / 2 - thirdSum;
    quotient[index] = firstSum - secondSum;
    amount[index] = alpha;
  }
  return { l: length, p: point, q: quotient, a: amount };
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
  let factor = 0;
  for (let xValue = 0; xValue < width; xValue++) {
    fx[xValue] = Math.cos((Math.PI / width) * cx * (xValue + 0.5));
  }
  for (let yValue = 0; yValue < height; yValue++) {
    const fy = Math.cos((Math.PI / height) * cy * (yValue + 0.5));
    for (let xValue = 0; xValue < width; xValue++) {
      factor += (channel[xValue + yValue * width] ?? 0) * (fx[xValue] ?? 0) * fy;
    }
  }
  return factor / (width * height);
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
    const dctCoefficientValue = dctCoefficient(channel, width, height, cx, cy, fx);
    if (cx !== 0 || cy !== 0) {
      ac.push(dctCoefficientValue);
      scale = Math.max(scale, Math.abs(dctCoefficientValue));
    } else {
      dc = dctCoefficientValue;
    }
  });
  if (scale) {
    for (let index = 0; index < ac.length; index++) {
      ac[index] = 0.5 + (0.5 / scale) * (ac[index] ?? 0);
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
  const {
    l: length,
    p: point,
    q: quotient,
    a: amount,
  } = toLpqa(data, width, height, avgR, avgG, avgB);
  const [lDc, lAc, lScale] = encodeChannel(length, Math.max(3, lx), Math.max(3, ly), width, height);
  const [pDc, pAc, pScale] = encodeChannel(point, 3, 3, width, height);
  const [qDc, qAc, qScale] = encodeChannel(quotient, 3, 3, width, height);
  const [aDc, aAc, aScale] = hasAlpha ? encodeChannel(amount, 5, 5, width, height) : [1, [], 0];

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
    for (const factor of channel) {
      const at = acStart + (acIndex >> 1);
      hash[at] = (hash[at] ?? 0) | (Math.round(15 * factor) << ((acIndex++ & 1) << 2));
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
  let innerIndex = 0;
  dctGrid(nx, ny, false, (cx, cy) => {
    const fy2 = (fy[cy] ?? 0) * 2;
    sum += chroma
      ? (ac[innerIndex++] ?? 0) * ((fx[cx] ?? 0) * fy2)
      : (ac[innerIndex++] ?? 0) * (fx[cx] ?? 0) * fy2;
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
  xValue: number,
  yValue: number,
  width: number,
  height: number,
): readonly [number, number, number, number] => {
  for (let cx = 0, count = Math.max(header.lx, header.hasAlpha ? 5 : 3); cx < count; cx++) {
    fx[cx] = Math.cos((Math.PI / width) * (xValue + 0.5) * cx);
  }
  for (let cy = 0, count = Math.max(header.ly, header.hasAlpha ? 5 : 3); cy < count; cy++) {
    fy[cy] = Math.cos((Math.PI / height) * (yValue + 0.5) * cy);
  }
  const firstSum = header.lDc + acSum(channels.l, fx, fy, header.lx, header.ly, false);
  const secondSum = header.pDc + acSum(channels.p, fx, fy, 3, 3, true);
  const thirdSum = header.qDc + acSum(channels.q, fx, fy, 3, 3, true);
  const fourthSum = header.hasAlpha
    ? header.aDc + acSum(channels.a, fx, fy, 5, 5, false)
    : header.aDc;
  return [firstSum, secondSum, thirdSum, fourthSum];
};

export const thumbHashDecode = (hash: Uint8Array): ThumbHashImage => {
  const header = thumbHashHeader(hash);
  const rounded = Math.round(header.ratio > 1 ? 32 : 32 * header.ratio);
  const secondRounded = Math.round(header.ratio > 1 ? 32 / header.ratio : 32);
  // A malformed header can store a zero grid dimension, which makes the ratio
  // infinite; hand back an empty image so the caller reports a bad hash.
  if (
    !Number.isFinite(rounded) ||
    !Number.isFinite(secondRounded) ||
    rounded < 1 ||
    secondRounded < 1
  ) {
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
  const data = new Uint8Array(rounded * secondRounded * 4);
  const fx: Array<number> = [];
  const fy: Array<number> = [];
  for (let yValue = 0, index = 0; yValue < secondRounded; yValue++) {
    for (let xValue = 0; xValue < rounded; xValue++, index += 4) {
      const [length, point, firstQuotient, first] = pixelLpqa(
        header,
        channels,
        fx,
        fy,
        xValue,
        yValue,
        rounded,
        secondRounded,
      );
      const firstDifference = length - (2 / 3) * point;
      const secondQuotient = (3 * length - firstDifference + firstQuotient) / 2;
      const secondDifference = secondQuotient - firstQuotient;
      data[index] = Math.max(0, 255 * Math.min(1, secondQuotient));
      data[index + 1] = Math.max(0, 255 * Math.min(1, secondDifference));
      data[index + 2] = Math.max(0, 255 * Math.min(1, firstDifference));
      data[index + 3] = Math.max(0, 255 * Math.min(1, first));
    }
  }
  return { width: rounded, height: secondRounded, data };
};

// Premultiplied RGBA to straight alpha, in place.
export const unpremultiply = (data: Uint8Array): Uint8Array => {
  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3] ?? 0;
    if (alpha !== 0 && alpha !== 255) {
      for (let code = index; code < index + 3; code++) {
        data[code] = Math.min(255, Math.round(((data[code] ?? 0) * 255) / alpha));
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
const encodeSrgb = Uint8Array.from({ length: ENCODE_STEPS + 1 }, (_, index) => {
  const quotient = index / ENCODE_STEPS;
  return Math.round(
    255 * (quotient <= 0.0031308 ? quotient * 12.92 : 1.055 * quotient ** (1 / 2.4) - 0.055),
  );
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
  for (let index = 0; index + 3 < rgba.length; index += 4) {
    const redEntry = red[rgba[index] ?? 0] ?? 0;
    const greenEntry = green[rgba[index + 1] ?? 0] ?? 0;
    const blueEntry = blue[rgba[index + 2] ?? 0] ?? 0;
    rgba[index] = toSrgbByte(matrix[0] * redEntry + matrix[1] * greenEntry + matrix[2] * blueEntry);
    rgba[index + 1] = toSrgbByte(
      matrix[3] * redEntry + matrix[4] * greenEntry + matrix[5] * blueEntry,
    );
    rgba[index + 2] = toSrgbByte(
      matrix[6] * redEntry + matrix[7] * greenEntry + matrix[8] * blueEntry,
    );
  }
};
