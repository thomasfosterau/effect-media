// How many frames an image holds, read from its container without decoding it.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import type * as MediaType from "../MediaType.ts";
import { ascii, be32 } from "./bytes.ts";
import { pngChunks, webpChunks } from "./containers.ts";
import { boxes, findBox, type Box } from "./isobmff.ts";
import { scan } from "./scan.ts";

// The length of a GIF colour table, from the packed byte that declares it.
const colourTable = (packed: number): number => (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0);

// Where a run of length-prefixed GIF sub-blocks ends, after its empty one.
const subBlocksEnd = (bytes: Uint8Array, start: number): number =>
  Option.getOrElse(
    scan(start, (at) => {
      const length = bytes[at];
      return length === undefined
        ? Option.none()
        : length === 0
          ? Option.some(at + 1)
          : at + 1 + length;
    }),
    () => bytes.length,
  );

const EXTENSION = 0x21;
const IMAGE = 0x2c;

const gif = (bytes: Uint8Array): number => {
  let frames = 0;
  scan(13 + colourTable(bytes[10] ?? 0), (at) => {
    const block = bytes[at];
    if (block === EXTENSION) {
      return subBlocksEnd(bytes, at + 2);
    }
    if (block !== IMAGE) {
      return Option.none();
    }
    frames += 1;
    // The descriptor and its colour table, then the LZW code size and the data.
    return subBlocksEnd(bytes, at + 10 + colourTable(bytes[at + 9] ?? 0) + 1);
  });
  return frames;
};

const webp = (bytes: Uint8Array): number =>
  Array.countBy(webpChunks(bytes), (chunk) => chunk.type === "ANMF");

// APNG's animation control chunk starts with the number of frames.
const png = (bytes: Uint8Array): number =>
  Option.match(
    Array.findFirst(pngChunks(bytes).chunks, (chunk) => chunk.type === "acTL"),
    { onNone: () => 1, onSome: ({ start }) => be32(bytes, start + 8) },
  );

const children = (bytes: Uint8Array, parent: Box, type: string): ReadonlyArray<Box> =>
  boxes(bytes, parent.start, parent.end).filter((box) => box.type === type);

// An image sequence is a track of pictures, one sample each (ISO/IEC 23008-12, 7).
const heif = (bytes: Uint8Array): number =>
  Option.match(findBox(bytes, 0, bytes.length, "moov"), {
    onNone: () => 1,
    onSome: (moov) =>
      children(bytes, moov, "trak")
        .flatMap((trak) => children(bytes, trak, "mdia"))
        .filter((mdia) =>
          children(bytes, mdia, "hdlr").some((hdlr) => ascii(bytes, hdlr.start + 8, 4) === "pict"),
        )
        .flatMap((mdia) => children(bytes, mdia, "minf"))
        .flatMap((minf) => children(bytes, minf, "stbl"))
        .flatMap((stbl) => children(bytes, stbl, "stsz"))
        .reduce((most, stsz) => Math.max(most, be32(bytes, stsz.start + 8)), 1),
  });

type Counters = {
  readonly [F in MediaType.ImageFormat]?: (bytes: Uint8Array) => number;
};

const counters: Counters = {
  avif: heif,
  gif,
  heif,
  png,
  webp,
};

/** The number of frames, at least 1. */
export const count = (bytes: Uint8Array, format: MediaType.ImageFormat): number =>
  Math.max(1, counters[format]?.(bytes) ?? 1);
