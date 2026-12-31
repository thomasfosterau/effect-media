// An image's pixel size, read from its container header without decoding it,
// so that a decompression bomb can be refused before any pixels are allocated.
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type { Orientation } from "../Exif.ts";
import type * as MediaType from "../MediaType.ts";
import { ascii, be16, be32, le16, le32 } from "./bytes.ts";
import { webpChunks } from "./containers.ts";
import { boxes, findBox, type Box } from "./isobmff.ts";
import * as Jpeg from "./jpeg.ts";

export interface Dimensions {
  readonly width: number;
  readonly height: number;
}

const positive = (width: number, height: number): Option.Option<Dimensions> =>
  width > 0 && height > 0 ? Option.some({ width, height }) : Option.none();

// IHDR is the first chunk: width and height are its first two fields.
const png = (bytes: Uint8Array): Option.Option<Dimensions> =>
  ascii(bytes, 12, 4) === "IHDR" ? positive(be32(bytes, 16), be32(bytes, 20)) : Option.none();

// The logical screen; every frame lies within it.
const gif = (bytes: Uint8Array): Option.Option<Dimensions> =>
  positive(le16(bytes, 6), le16(bytes, 8));

const jpeg = (bytes: Uint8Array): Option.Option<Dimensions> =>
  Option.flatMap(Jpeg.frame(bytes), ({ width, height }) => positive(width, height));

const webp = (bytes: Uint8Array): Option.Option<Dimensions> =>
  Option.flatMap(Array.head(webpChunks(bytes)), ({ type, data }) =>
    Match.value(type).pipe(
      // 24-bit canvas width and height, each minus one.
      Match.when("VP8X", () =>
        positive((le32(data, 4) & 0xff_ffff) + 1, ((le32(data, 6) >>> 8) & 0xff_ffff) + 1),
      ),
      // A signature byte, then 14-bit width and height, each minus one.
      Match.when("VP8L", () => {
        const bits = le32(data, 1);
        return data[0] === 0x2f
          ? positive((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
          : Option.none();
      }),
      // The key frame's start code, then 14-bit width and height.
      Match.when("VP8 ", () =>
        data[3] === 0x9d && data[4] === 0x01 && data[5] === 0x2a
          ? positive(le16(data, 6) & 0x3fff, le16(data, 8) & 0x3fff)
          : Option.none(),
      ),
      Match.orElse(() => Option.none()),
    ),
  );

// HEIF and AVIF give each image item an `ispe` property (ISO/IEC 23008-12, 6.5.3).
// The largest one bounds the primary image, including a grid of tiles.
const largestExtent = (bytes: Uint8Array, ipco: Box): Option.Option<Dimensions> =>
  Array.reduce(
    boxes(bytes, ipco.start, ipco.end).filter((box) => box.type === "ispe"),
    Option.none<Dimensions>(),
    (largest, ispe) =>
      Option.match(positive(be32(bytes, ispe.start + 4), be32(bytes, ispe.start + 8)), {
        onNone: () => largest,
        onSome: (found) =>
          Option.isSome(largest) &&
          largest.value.width * largest.value.height >= found.width * found.height
            ? largest
            : Option.some(found),
      }),
  );

// The primary item's ID (`pitm`, 8.11.4 of ISO/IEC 14496-12): 16 bits in version 0, 32 after.
const primaryItem = (bytes: Uint8Array, meta: Box): Option.Option<number> =>
  Option.map(findBox(bytes, meta.start + 4, meta.end, "pitm"), (pitm) =>
    bytes[pitm.start] === 0 ? be16(bytes, pitm.start + 4) : be32(bytes, pitm.start + 4),
  );

// The 1-based `ipco` indices of an item's properties, from `ipma` (ISO/IEC 23008-12, 9.3.2).
const propertiesOf = (bytes: Uint8Array, ipma: Box, item: number): ReadonlyArray<number> => {
  const idSize = (bytes[ipma.start] ?? 0) < 1 ? 2 : 4;
  const wideIndices = ((bytes[ipma.start + 3] ?? 0) & 1) === 1;
  const indexSize = wideIndices ? 2 : 1;
  const entry = (at: number, left: number): ReadonlyArray<number> => {
    if (left === 0 || at + idSize + 1 > ipma.end) {
      return [];
    }
    const id = idSize === 2 ? be16(bytes, at) : be32(bytes, at);
    const associations = bytes[at + idSize] ?? 0;
    const first = at + idSize + 1;
    const next = first + associations * indexSize;
    if (next > ipma.end) {
      return [];
    }
    if (id !== item) {
      return entry(next, left - 1);
    }
    if (associations === 0) {
      return [];
    }
    // The top bit of each association marks it essential; the rest is the index.
    return Array.makeBy(associations, (index) =>
      wideIndices ? be16(bytes, first + index * 2) & 0x7fff : (bytes[first + index] ?? 0) & 0x7f,
    );
  };
  return entry(ipma.start + 8, be32(bytes, ipma.start + 4));
};

// A display transform as the matrix taking stored (x, y) to displayed, y pointing down.
type Matrix = readonly [number, number, number, number];

const MATRIX = {
  1: [1, 0, 0, 1],
  2: [-1, 0, 0, 1],
  3: [-1, 0, 0, -1],
  4: [1, 0, 0, -1],
  5: [0, 1, 1, 0],
  6: [0, -1, 1, 0],
  7: [0, -1, -1, 0],
  8: [0, 1, -1, 0],
} as const satisfies { readonly [O in Orientation]: Matrix };

const ORIENTATIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const satisfies ReadonlyArray<Orientation>;

// `next` applied after `first`.
const then = (first: Matrix, next: Matrix): Matrix => [
  next[0] * first[0] + next[1] * first[2],
  next[0] * first[1] + next[1] * first[3],
  next[2] * first[0] + next[3] * first[2],
  next[2] * first[1] + next[3] * first[3],
];

const orientationOf = (matrix: Matrix): Orientation =>
  Option.getOrElse(
    Array.findFirst(ORIENTATIONS, (orientation) =>
      MATRIX[orientation].every((value, index) => value === matrix[index]),
    ),
    (): Orientation => 1,
  );

// `irot` turns anticlockwise in quarter turns (ISO/IEC 23008-12, 6.5.10). `imir`
// (6.5.12) swaps top and bottom (axis 0) or left and right (axis 1), as libheif
// reads and writes it.
const transformOf = (bytes: Uint8Array, property: Box): Option.Option<Orientation> =>
  property.type === "irot"
    ? Option.some(([1, 8, 3, 6] as const)[(bytes[property.start] ?? 0) & 3] ?? 1)
    : property.type === "imir"
      ? Option.some(((bytes[property.start] ?? 0) & 1) === 0 ? 4 : 2)
      : Option.none();

interface Primary {
  readonly extent: Dimensions;
  readonly orientation: Orientation;
}

interface Properties {
  /** Every item's properties. */
  readonly ipco: Box;
  /** The primary image's own, in the order `ipma` lists them. */
  readonly own: ReadonlyArray<Box>;
}

const primaryPropertiesOf = (bytes: Uint8Array): Option.Option<Properties> =>
  Option.flatMap(findBox(bytes, 0, bytes.length, "meta"), (meta) =>
    Option.flatMap(findBox(bytes, meta.start + 4, meta.end, "iprp"), (iprp) =>
      Option.map(findBox(bytes, iprp.start, iprp.end, "ipco"), (ipco) => {
        const all = boxes(bytes, ipco.start, ipco.end);
        const indices = Option.match(
          Option.all({
            item: primaryItem(bytes, meta),
            ipma: findBox(bytes, iprp.start, iprp.end, "ipma"),
          }),
          { onNone: () => [], onSome: ({ item, ipma }) => propertiesOf(bytes, ipma, item) },
        );
        return {
          ipco,
          own: Array.getSomes(indices.map((index) => Option.fromUndefinedOr(all[index - 1]))),
        };
      }),
    ),
  );

/** The properties an AVIF or HEIF gives its primary image, such as its colour (`colr`). */
export const primaryProperties = (bytes: Uint8Array): ReadonlyArray<Box> =>
  Option.match(primaryPropertiesOf(bytes), { onNone: () => [], onSome: ({ own }) => own });

// The primary image's extent and the rotation and mirroring its properties
// apply, in order, as the EXIF orientation that does the same.
const primary = (bytes: Uint8Array): Option.Option<Primary> =>
  Option.flatMap(primaryPropertiesOf(bytes), ({ ipco, own }) =>
    Option.map(largestExtent(bytes, ipco), (extent) => {
      const matrix = Array.reduce<Box, Matrix>(own, MATRIX[1], (sum, property) =>
        Option.match(transformOf(bytes, property), {
          onNone: () => sum,
          onSome: (orientation) => then(sum, MATRIX[orientation]),
        }),
      );
      return { extent, orientation: orientationOf(matrix) };
    }),
  );

// Decoders apply the container's rotation, so the decoded size has it applied.
const heif = (bytes: Uint8Array): Option.Option<Dimensions> =>
  Option.map(primary(bytes), ({ extent, orientation }) =>
    orientation >= 5 ? { width: extent.height, height: extent.width } : extent,
  );

/**
 * The rotation and mirroring an AVIF or HEIF container applies to its primary
 * image, as the EXIF orientation that does the same; 1 when it applies none.
 */
export const containerOrientation = (bytes: Uint8Array): Orientation =>
  Option.match(primary(bytes), { onNone: () => 1, onSome: ({ orientation }) => orientation });

type Readers = {
  readonly [F in MediaType.ImageFormat]?: (bytes: Uint8Array) => Option.Option<Dimensions>;
};

const readers: Readers = { avif: heif, gif, heif, jpeg, png, webp };

/** Whether {@link read} knows where this format keeps its size. */
export const readable = (format: MediaType.ImageFormat): boolean => readers[format] !== undefined;

/** The size an image's header declares, for the formats {@link readable} lists. */
export const read = (bytes: Uint8Array, format: MediaType.ImageFormat): Option.Option<Dimensions> =>
  Option.flatMap(Option.fromUndefinedOr(readers[format]), (reader) => reader(bytes));
