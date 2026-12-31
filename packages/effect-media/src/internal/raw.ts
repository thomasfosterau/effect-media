// Camera RAW files: telling them apart from the TIFF and MP4 files whose
// structure they borrow, and finding the JPEG previews they carry. The sensor
// data itself is never read.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { ascii, be16, be32, be64, le16, le32, startsWith } from "./bytes.ts";
import { boxes, findBox, type Box } from "./isobmff.ts";
import * as Jpeg from "./jpeg.ts";
import { TIFF_BIG, TIFF_LITTLE } from "./tiff.ts";

export type RawFormat = "arw" | "cr2" | "cr3" | "dng" | "nef";

// --- TIFF directories --------------------------------------------------------------

const Tag = {
  NewSubfileType: 0x00fe,
  Compression: 0x0103,
  Make: 0x010f,
  StripOffsets: 0x0111,
  StripByteCounts: 0x0117,
  SubIfds: 0x014a,
  JpegOffset: 0x0201,
  JpegLength: 0x0202,
  DngVersion: 0xc612,
} as const;

interface Entry {
  readonly tag: number;
  readonly type: number;
  readonly count: number;
  readonly at: number;
}

interface Directory {
  readonly entries: ReadonlyArray<Entry>;
  readonly next: number;
}

export const isTiff = (bytes: Uint8Array): boolean =>
  startsWith(bytes, TIFF_LITTLE) || startsWith(bytes, TIFF_BIG);

// Enough for any camera's file; a crafted one cannot make the search grow.
const MAX_DIRECTORIES = 32;

const find = ({ entries }: Directory, tag: number): Option.Option<Entry> =>
  Array.findFirst(entries, (entry) => entry.tag === tag);

const reader = (bytes: Uint8Array) => {
  const little = startsWith(bytes, TIFF_LITTLE);
  const u16 = (at: number) => (little ? le16(bytes, at) : be16(bytes, at));
  const u32 = (at: number) => (little ? le32(bytes, at) : be32(bytes, at));

  const directory = (offset: number): Directory => {
    const count = offset >= 8 ? u16(offset) : 0;
    const end = offset + 2 + count * 12;
    return end + 4 > bytes.length
      ? { entries: [], next: 0 }
      : {
          entries: globalThis.Array.from({ length: count }, (_, index) => {
            const at = offset + 2 + index * 12;
            return { tag: u16(at), type: u16(at + 2), count: u32(at + 4), at: at + 8 };
          }),
          next: u32(end),
        };
  };

  // A tag's SHORT, LONG or IFD values, as many as `MAX_DIRECTORIES`.
  const numbers = (from: Directory, tag: number): ReadonlyArray<number> =>
    Option.match(find(from, tag), {
      onNone: () => [],
      onSome: ({ type, count, at }) => {
        const size = type === 3 ? 2 : 4;
        const start = count * size <= 4 ? at : u32(at);
        return globalThis.Array.from({ length: Math.min(count, MAX_DIRECTORIES) }, (_, index) =>
          size === 2 ? u16(start + index * size) : u32(start + index * size),
        );
      },
    });

  const text = (from: Directory, tag: number): string =>
    Option.match(find(from, tag), {
      onNone: () => "",
      onSome: ({ count, at }) => ascii(bytes, count <= 4 ? at : u32(at), Math.min(count, 64)),
    });

  return { directory, first: u32(4), numbers, text };
};

type Reader = ReturnType<typeof reader>;

const value = (tiff: Reader, from: Directory, tag: number): Option.Option<number> =>
  Array.head(tiff.numbers(from, tag));

const subdirectories = (tiff: Reader, from: Directory): ReadonlyArray<Directory> =>
  tiff.numbers(from, Tag.SubIfds).map(tiff.directory);

// Compression schemes only a camera writes: Nikon's NEF and Sony's ARW.
const isCameraCompression = (scheme: number): boolean => scheme === 34713 || scheme === 32767;

// A maker's RAW file keeps a reduced image first and the sensor data in a
// subdirectory. A TIFF exported by the maker's software has the photo first.
const isMakerRaw = (tiff: Reader, ifd0: Directory): boolean => {
  const subs = subdirectories(tiff, ifd0);
  return (
    Array.isReadonlyArrayNonEmpty(subs) &&
    (Option.exists(value(tiff, ifd0, Tag.NewSubfileType), (type) => (type & 1) === 1) ||
      [ifd0, ...subs].some((ifd) =>
        Option.exists(value(tiff, ifd, Tag.Compression), isCameraCompression),
      ))
  );
};

/** The RAW format of a file with TIFF's signature, or `None` for a plain TIFF. */
export const tiffFormat = (bytes: Uint8Array): Option.Option<Exclude<RawFormat, "cr3">> => {
  // Canon marks CR2 straight after the TIFF header.
  if (ascii(bytes, 8, 2) === "CR" && bytes[10] === 2) {
    return Option.some("cr2");
  }
  const tiff = reader(bytes);
  const ifd0 = tiff.directory(tiff.first);
  // First: a DNG converted from another camera's file keeps that camera's `Make`.
  if (Option.isSome(find(ifd0, Tag.DngVersion))) {
    return Option.some("dng");
  }
  const make = tiff.text(ifd0, Tag.Make).toUpperCase();
  const maker = make.startsWith("NIKON")
    ? Option.some("nef" as const)
    : make.startsWith("SONY")
      ? Option.some("arw" as const)
      : Option.none();
  return Option.filter(maker, () => isMakerRaw(tiff, ifd0));
};

// --- previews ------------------------------------------------------------------------

interface Range {
  readonly at: number;
  readonly length: number;
}

const ranges = (at: ReadonlyArray<number>, lengths: ReadonlyArray<number>): ReadonlyArray<Range> =>
  at.length === 1 && lengths.length === 1 ? [{ at: at[0] ?? 0, length: lengths[0] ?? 0 }] : [];

// Old-style and new-style JPEG compression. Lossless JPEG sensor data shares
// them, and `toPreview` rejects it by its start-of-frame marker.
const isJpegCompression = (scheme: number): boolean => scheme === 6 || scheme === 7;

const tiffRanges = (bytes: Uint8Array): ReadonlyArray<Range> => {
  const tiff = reader(bytes);
  const queue: Array<Directory> = [tiff.directory(tiff.first)];
  // `queue` grows as it is walked: each directory adds the ones it points at.
  return Array.makeBy(MAX_DIRECTORIES, (index) => index).flatMap((index) => {
    const ifd = queue[index];
    if (ifd === undefined) {
      return [];
    }
    queue.push(...subdirectories(tiff, ifd));
    if (ifd.next !== 0) {
      queue.push(tiff.directory(ifd.next));
    }
    const isJpeg = Option.exists(value(tiff, ifd, Tag.Compression), isJpegCompression);
    const strips = isJpeg
      ? ranges(tiff.numbers(ifd, Tag.StripOffsets), tiff.numbers(ifd, Tag.StripByteCounts))
      : [];
    return strips.concat(
      ranges(tiff.numbers(ifd, Tag.JpegOffset), tiff.numbers(ifd, Tag.JpegLength)),
    );
  });
};

const path = (bytes: Uint8Array, from: Box, types: ReadonlyArray<string>): Option.Option<Box> =>
  Array.reduce(types, Option.some(from), (box, type) =>
    Option.flatMap(box, ({ start, end }) => findBox(bytes, start, end, type)),
  );

// The first sample of a track: a CR3 stores each image as a track of one sample.
const firstSample = (bytes: Uint8Array, trak: Box): Option.Option<Range> =>
  Option.flatMap(path(bytes, trak, ["mdia", "minf", "stbl"]), (stbl) =>
    Option.all({
      length: Option.map(findBox(bytes, stbl.start, stbl.end, "stsz"), ({ start }) => {
        // One size for every sample, or a table of sizes.
        const uniform = be32(bytes, start + 4);
        return uniform === 0 ? be32(bytes, start + 12) : uniform;
      }),
      at: Option.orElse(
        Option.map(findBox(bytes, stbl.start, stbl.end, "co64"), ({ start }) =>
          be64(bytes, start + 8),
        ),
        () =>
          Option.map(findBox(bytes, stbl.start, stbl.end, "stco"), ({ start }) =>
            be32(bytes, start + 8),
          ),
      ),
    }),
  );

const UUID_LENGTH = 16;

// Canon's preview box sits in a `uuid` box, after 8 bytes of counts. Its header
// holds the JPEG's length 12 bytes in, and the JPEG follows.
const canonPreview = (bytes: Uint8Array, uuid: Box): Option.Option<Range> =>
  Option.map(findBox(bytes, uuid.start + UUID_LENGTH + 8, uuid.end, "PRVW"), ({ start }) => ({
    at: start + 16,
    length: be32(bytes, start + 12),
  }));

const cr3Ranges = (bytes: Uint8Array): ReadonlyArray<Range> => {
  const top = boxes(bytes, 0, bytes.length);
  const tracks = top
    .filter((box) => box.type === "moov")
    .flatMap(({ start, end }) => boxes(bytes, start, end))
    .filter((box) => box.type === "trak");
  return Array.getSomes([
    ...tracks.map((trak) => firstSample(bytes, trak)),
    ...top.filter((box) => box.type === "uuid").map((uuid) => canonPreview(bytes, uuid)),
  ]);
};

interface Preview {
  readonly bytes: Uint8Array;
  readonly pixels: number;
}

// Baseline, extended and progressive: the JPEGs every decoder reads.
const isViewable = (marker: number): boolean => marker >= 0xc0 && marker <= 0xc2;

const toPreview = (bytes: Uint8Array, { at, length }: Range): Option.Option<Preview> => {
  if (length === 0 || at + length > bytes.length || !startsWith(bytes, [0xff, 0xd8, 0xff], at)) {
    return Option.none();
  }
  const jpeg = bytes.subarray(at, at + length);
  return Option.flatMap(Jpeg.frame(jpeg), ({ marker, width, height }) =>
    isViewable(marker) && width > 0 && height > 0
      ? Option.some({ bytes: jpeg, pixels: width * height })
      : Option.none(),
  );
};

const byPixels = Order.mapInput(Order.Number, (preview: Preview) => preview.pixels);

/** The largest JPEG a RAW file carries, as a view of its bytes. */
export const preview = (bytes: Uint8Array): Option.Option<Uint8Array> => {
  const found = Array.getSomes(
    (isTiff(bytes) ? tiffRanges(bytes) : cr3Ranges(bytes)).map((range) => toPreview(bytes, range)),
  );
  return Array.match(found, {
    onEmpty: () => Option.none(),
    onNonEmpty: (previews) => Option.some(Array.max(previews, byPixels).bytes),
  });
};

/** The TIFF structure in which a CR3 records its camera and orientation: the `CMT1` box Canon keeps in `moov`. */
export const cr3Metadata = (bytes: Uint8Array): Option.Option<Uint8Array> =>
  Option.flatMap(findBox(bytes, 0, bytes.length, "moov"), (moov) =>
    Array.head(
      Array.getSomes(
        boxes(bytes, moov.start, moov.end)
          .filter((box) => box.type === "uuid")
          .map((uuid) => findBox(bytes, uuid.start + UUID_LENGTH, uuid.end, "CMT1")),
      ),
    ),
  ).pipe(Option.map(({ start, end }) => bytes.subarray(start, end)));
