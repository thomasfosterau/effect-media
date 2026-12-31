/**
 * A minimal PNG writer: 8-bit RGBA, no filtering, deflated with the runtime's
 * `CompressionStream`. The Images binding only reads encoded images, so pixels
 * travel to it as PNG.
 */

const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let code = index;
  for (let position = 0; position < 8; position++) {
    code = code & 1 ? 0xedb88320 ^ (code >>> 1) : code >>> 1;
  }
  return code >>> 0;
});

const crc32 = (bytes: Uint8Array): number => {
  let code = 0xffffffff;
  for (const byte of bytes) {
    code = (crcTable[(code ^ byte) & 0xff] ?? 0) ^ (code >>> 8);
  }
  return (code ^ 0xffffffff) >>> 0;
};

const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++) {
    out[4 + index] = type.charCodeAt(index);
  }
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};

/** A stream of one chunk of bytes. */
export const streamOf = <B extends Uint8Array>(bytes: B): ReadableStream<B> =>
  new ReadableStream({
    start: (controller) => {
      controller.enqueue(bytes);
      controller.close();
    },
  });

/** Every byte of a stream. */
export const collect = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(stream).arrayBuffer());

/** Encodes `width × height` RGBA pixels as a PNG. */
export const encode = async (
  width: number,
  height: number,
  rgba: Uint8Array,
): Promise<Uint8Array> => {
  const stride = width * 4;
  // Each row starts with its filter type: 0, none.
  const scanlines = new Uint8Array((stride + 1) * height);
  for (let yValue = 0; yValue < height; yValue++) {
    scanlines.set(rgba.subarray(yValue * stride, (yValue + 1) * stride), yValue * (stride + 1) + 1);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits per channel, RGBA, deflate, adaptive filtering, no interlace
  // "deflate" is the zlib format PNG's IDAT holds.
  const compressed = await collect(
    streamOf(scanlines).pipeThrough(new CompressionStream("deflate")),
  );
  const parts = [
    Uint8Array.from(signature),
    chunk("IHDR", header),
    chunk("IDAT", compressed),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  parts.reduce((offset, part) => {
    out.set(part, offset);
    return offset + part.length;
  }, 0);
  return out;
};
