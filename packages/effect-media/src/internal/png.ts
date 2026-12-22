// A minimal PNG writer: 8-bit RGBA, one stored (uncompressed) deflate block
// per scanline, as the ThumbHash reference does. No compression library needed.
import { asciiBytes, concat, crc32, toBe32 } from "./bytes.ts";

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const chunk = (type: string, data: ReadonlyArray<number>): Array<number> => {
  const body = [...asciiBytes(type), ...data];
  return [...toBe32(data.length), ...body, ...toBe32(crc32(Uint8Array.from(body)))];
};

// The Adler-32 that the zlib stream carries (RFC 1950).
const adler32 = (bytes: Uint8Array): number => {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + (bytes[i] ?? 0)) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
};

/** Encodes 8-bit RGBA pixels as a PNG file. */
export const encodePng = (width: number, height: number, rgba: Uint8Array): Uint8Array => {
  const row = width * 4 + 1;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0; // filter type: none
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * row + 1);
  }
  const idat: Array<number> = [0x78, 0x01]; // zlib header: deflate, 32K window
  for (let y = 0; y < height; y++) {
    const start = y * row;
    idat.push(
      y + 1 < height ? 0 : 1, // final block?
      row & 255,
      row >> 8,
      ~row & 255,
      (row >> 8) ^ 255,
    );
    idat.push(...raw.subarray(start, start + row));
  }
  idat.push(...toBe32(adler32(raw)));
  const ihdr = [...toBe32(width), ...toBe32(height), 8, 6, 0, 0, 0];
  return concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", [])]);
};
