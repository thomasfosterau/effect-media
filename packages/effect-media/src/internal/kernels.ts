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
