// The Multi-Picture Format index (CIPA DC-007): the JPEG segment that says where
// the images after the primary one are, such as an Ultra HDR photo's gain map.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { asciiBytes, be16, be32, le16, le32, startsWith, toBe32, toLe32 } from "./bytes.ts";
import type { Segment } from "./jpeg.ts";
import { TIFF_BIG, TIFF_LITTLE } from "./tiff.ts";

const HEADER = [...asciiBytes("MPF"), 0];

// The marker, the length and `HEADER` come before the TIFF header, which
// offsets count from.
const TIFF_AT = 8;

export const isMpf = (bytes: Uint8Array, segment: Segment): boolean =>
  segment.marker === 0xe2 && startsWith(bytes, HEADER, segment.start + 4);

const ENTRIES_TAG = 0xb002;
const ENTRY_LENGTH = 16;

interface Entry {
  /** Where the entry is, from the start of the segment. */
  readonly at: number;
  readonly start: number;
  readonly end: number;
}

/** The images an index lists after the primary one, by position in the file. */
export interface Index {
  readonly little: boolean;
  /** Where the primary image's entry is, from the start of the segment. */
  readonly primaryAt: number;
  readonly images: ReadonlyArray<Entry>;
}

/** Reads an index. `None` when it is malformed or lists nothing but the primary image. */
export const read = (bytes: Uint8Array, segment: Segment): Option.Option<Index> => {
  const tiffAt = segment.start + TIFF_AT;
  const little = startsWith(bytes, TIFF_LITTLE, tiffAt);
  if (!little && !startsWith(bytes, TIFF_BIG, tiffAt)) {
    return Option.none();
  }
  const u16 = (at: number) => (little ? le16(bytes, at) : be16(bytes, at));
  const u32 = (at: number) => (little ? le32(bytes, at) : be32(bytes, at));
  const directory = tiffAt + u32(tiffAt + 4);
  if (directory + 2 > segment.end) {
    return Option.none();
  }
  const fields = Array.makeBy(Math.max(1, u16(directory)), (index) => directory + 2 + index * 12);
  return Array.findFirst(fields, (at) => at + 12 <= segment.end && u16(at) === ENTRIES_TAG).pipe(
    Option.map((at) => ({ length: u32(at + 4), at: tiffAt + u32(at + 8) })),
    Option.filter(
      ({ length, at }) =>
        length >= ENTRY_LENGTH * 2 && length % ENTRY_LENGTH === 0 && at + length <= segment.end,
    ),
    Option.map(({ length, at: first }) => ({
      little,
      primaryAt: first - segment.start,
      images: Array.makeBy(length / ENTRY_LENGTH - 1, (index) => {
        const at = first + (index + 1) * ENTRY_LENGTH;
        const start = tiffAt + u32(at + 8);
        return { at: at - segment.start, start, end: start + u32(at + 4) };
      }),
    })),
  );
};

/**
 * The index's segment for a file whose primary image is now `primaryLength`
 * long, with the segment at `segmentAt` and everything after the primary image
 * `shift` bytes further on than it was.
 */
export const moved = (
  segment: Uint8Array,
  index: Index,
  to: { readonly segmentAt: number; readonly primaryLength: number; readonly shift: number },
): Uint8Array => {
  const out = segment.slice();
  const u32 = index.little ? toLe32 : toBe32;
  out.set(u32(to.primaryLength), index.primaryAt + 4);
  index.images.forEach(({ at, start }) => {
    out.set(u32(start + to.shift - to.segmentAt - TIFF_AT), at + 8);
  });
  return out;
};
