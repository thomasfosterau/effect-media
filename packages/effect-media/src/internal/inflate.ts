// Decompresses zlib data (RFC 1950 and 1951), for the ICC profile inside a PNG.
// `DecompressionStream` is asynchronous and not in every runtime's types.
import * as Option from "effect/Option";

// Lengths and distances: the base value of each code, and its extra bits.
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DISTANCE_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049,
  3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DISTANCE_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const MAX_BITS = 15;

/** A canonical Huffman code: how many codes each bit length has, and the symbols in code order. */
interface Huffman {
  readonly counts: Uint16Array;
  readonly symbols: Uint16Array;
}

const huffman = (lengths: ReadonlyArray<number>): Huffman => {
  const counts = new Uint16Array(MAX_BITS + 1);
  for (const length of lengths) {
    counts[length] = (counts[length] ?? 0) + 1;
  }
  counts[0] = 0;
  const offsets = new Uint16Array(MAX_BITS + 2);
  for (let bits = 1; bits <= MAX_BITS; bits++) {
    offsets[bits + 1] = (offsets[bits] ?? 0) + (counts[bits] ?? 0);
  }
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((length, symbol) => {
    if (length !== 0) {
      const at = offsets[length] ?? 0;
      symbols[at] = symbol;
      offsets[length] = at + 1;
    }
  });
  return { counts, symbols };
};

const repeat = (value: number, times: number): ReadonlyArray<number> =>
  Array.from({ length: times }, () => value);

const FIXED_LITERALS = huffman([
  ...repeat(8, 144),
  ...repeat(9, 112),
  ...repeat(7, 24),
  ...repeat(8, 8),
]);
const FIXED_DISTANCES = huffman(repeat(5, 30));

/**
 * The decompressed data, or `None` when it is malformed or longer than `limit`.
 * The checksum is not verified.
 */
export const inflate = (input: Uint8Array, limit: number): Option.Option<Uint8Array> => {
  let out = new Uint8Array(Math.min(limit, 4096));
  let written = 0;
  let at = 2; // after the zlib header
  let bitBuffer = 0;
  let bitCount = 0;
  const status = { failed: (input[0] ?? 0) % 16 !== 8 };

  const bits = (count: number): number => {
    while (bitCount < count) {
      if (at >= input.length) {
        status.failed = true;
        return 0;
      }
      bitBuffer |= (input[at] ?? 0) << bitCount;
      at += 1;
      bitCount += 8;
    }
    const value = bitBuffer & ((1 << count) - 1);
    bitBuffer >>>= count;
    bitCount -= count;
    return value;
  };

  const symbol = ({ counts, symbols }: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let size = 1; size <= MAX_BITS && !status.failed; size++) {
      code |= bits(1);
      const count = counts[size] ?? 0;
      if (code - count < first) {
        return symbols[index + code - first] ?? 0;
      }
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    status.failed = true;
    return 0;
  };

  const push = (byte: number): void => {
    if (written >= limit) {
      status.failed = true;
      return;
    }
    if (written === out.length) {
      const grown = new Uint8Array(Math.min(limit, out.length * 2));
      grown.set(out);
      out = grown;
    }
    out[written] = byte;
    written += 1;
  };

  const stored = (): void => {
    bitBuffer = 0;
    bitCount = 0;
    const size = (input[at] ?? 0) | ((input[at + 1] ?? 0) << 8);
    at += 4;
    status.failed ||= at + size > input.length;
    for (let index = 0; index < size && !status.failed; index++) {
      push(input[at + index] ?? 0);
    }
    at += size;
  };

  // Repeats `size` bytes from `distance` back, which may run into what it writes.
  const copy = (size: number, distance: number): void => {
    status.failed ||= size === 0 || distance === 0 || distance > written;
    for (let index = 0; index < size && !status.failed; index++) {
      push(out[written - distance] ?? 0);
    }
  };

  const compressed = (literals: Huffman, distances: Huffman): void => {
    while (!status.failed) {
      const next = symbol(literals);
      if (next === 256) {
        return;
      }
      if (next < 256) {
        push(next);
      } else {
        const size = (LENGTH_BASE[next - 257] ?? 0) + bits(LENGTH_EXTRA[next - 257] ?? 0);
        const code = symbol(distances);
        copy(size, (DISTANCE_BASE[code] ?? 0) + bits(DISTANCE_EXTRA[code] ?? 0));
      }
    }
  };

  // Code lengths, themselves compressed: 16 repeats the last, 17 and 18 repeat zero.
  const codeLengths = (codes: Huffman, count: number): ReadonlyArray<number> => {
    const lengths: Array<number> = [];
    while (lengths.length < count && !status.failed) {
      const next = symbol(codes);
      if (next < 16) {
        lengths.push(next);
      } else if (next === 16) {
        const previous = lengths.at(-1);
        status.failed ||= previous === undefined;
        lengths.push(...repeat(previous ?? 0, 3 + bits(2)));
      } else {
        lengths.push(...repeat(0, next === 17 ? 3 + bits(3) : 11 + bits(7)));
      }
    }
    return lengths;
  };

  const dynamic = (): void => {
    const literalCount = bits(5) + 257;
    const distanceCount = bits(5) + 1;
    const codeCount = bits(4) + 4;
    const forCodes = repeat(0, 19).slice();
    for (let index = 0; index < codeCount; index++) {
      forCodes[CODE_LENGTH_ORDER[index] ?? 0] = bits(3);
    }
    const lengths = codeLengths(huffman(forCodes), literalCount + distanceCount);
    compressed(
      huffman(lengths.slice(0, literalCount)),
      huffman(lengths.slice(literalCount, literalCount + distanceCount)),
    );
  };

  let last = false;
  while (!last && !status.failed) {
    last = bits(1) === 1;
    const kind = bits(2);
    if (kind === 0) {
      stored();
    } else if (kind === 1) {
      compressed(FIXED_LITERALS, FIXED_DISTANCES);
    } else if (kind === 2) {
      dynamic();
    } else {
      status.failed = true;
    }
  }
  return status.failed ? Option.none() : Option.some(out.subarray(0, written));
};
