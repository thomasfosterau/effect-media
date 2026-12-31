// MP4 and QuickTime movies (ISO/IEC 14496-12, and Apple's QuickTime File
// Format): everything here works on the `moov` box, which describes the media
// and holds none of it.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Geometry from "../Geometry.ts";
import { ascii, be16, be32, be64, concat, asciiBytes, decodeText, startsWith } from "./bytes.ts";
import { boxes, findBox, type Box } from "./isobmff.ts";
import { scan } from "./scan.ts";
import { codecOf, rotationOf, Track } from "./video.ts";
import * as Xmp from "./xmp.ts";

/** Replacement bytes for part of a file, of the same length. */
export interface Patch {
  readonly offset: number;
  readonly bytes: Uint8Array;
}

/** A range of the file, not of the `moov` box. */
export interface Range {
  readonly offset: number;
  readonly length: number;
}

export interface Position {
  readonly latitude: number;
  readonly longitude: number;
  readonly altitude: Option.Option<number>;
}

const childrenOf = (bytes: Uint8Array, box: Box): ReadonlyArray<Box> =>
  boxes(bytes, box.start, box.end);

/** Follows a path of box types down from `parent`. */
export const at = (
  bytes: Uint8Array,
  parent: Box,
  ...path: ReadonlyArray<string>
): Option.Option<Box> =>
  Array.reduce(path, Option.some(parent), (current: Option.Option<Box>, type) =>
    Option.flatMap(current, (box) => findBox(bytes, box.start, box.end, type)),
  );

const signed32 = (value: number): number => (value >= 0x8000_0000 ? value - 0x1_0000_0000 : value);
const fixed = (bytes: Uint8Array, offset: number): number =>
  signed32(be32(bytes, offset)) / 0x1_0000;

// --- times -----------------------------------------------------------------------

// The start of 1904, in milliseconds since 1970.
const EPOCH_1904 = -2_082_844_800_000;

export interface Header {
  readonly timescale: number;
  readonly seconds: Option.Option<number>;
  /** Milliseconds since 1970, from a clock in UTC. */
  readonly created: Option.Option<number>;
}

/** The fields that `mvhd` and `mdhd` start with. */
export const readHeader = (bytes: Uint8Array, box: Box): Header => {
  const isLong = bytes[box.start] === 1;
  const created = isLong ? be64(bytes, box.start + 4) : be32(bytes, box.start + 4);
  const timescale = be32(bytes, box.start + (isLong ? 20 : 12));
  const duration = isLong ? be64(bytes, box.start + 24) : be32(bytes, box.start + 16);
  const isKnown = duration > 0 && duration < (isLong ? 2 ** 63 : 0xffff_ffff) && timescale > 0;
  return {
    timescale,
    seconds: isKnown ? Option.some(duration / timescale) : Option.none(),
    created: created === 0 ? Option.none() : Option.some(EPOCH_1904 + created * 1000),
  };
};

// --- tracks ----------------------------------------------------------------------

const positive = (width: number, height: number): Option.Option<Geometry.Size> =>
  width > 0 && height > 0 ? Option.some(Geometry.size(width, height)) : Option.none();

const headingOf = (yValue: number, xValue: number): number =>
  (Math.atan2(yValue, xValue) * 180) / Math.PI;

// The matrix and size that end a `tkhd`: how to place the picture on screen.
const display = (bytes: Uint8Array, tkhd: Box) => {
  const matrix = tkhd.start + (bytes[tkhd.start] === 1 ? 52 : 40);
  const entry = (index: number) => fixed(bytes, matrix + index * 4);
  // Row by row: a, b, u, c, d, v, x, y, w.
  const isMirrored = entry(0) * entry(4) - entry(1) * entry(3) < 0;
  return {
    // A mirrored picture is measured by its other axis.
    rotation: rotationOf(
      isMirrored ? headingOf(-entry(3), entry(4)) : headingOf(entry(1), entry(0)),
    ),
    size: positive(Math.round(entry(9)), Math.round(entry(10))),
  };
};

interface Entry {
  readonly codecId: string;
  readonly box: Box;
}

const sampleEntries = (bytes: Uint8Array, trak: Box): ReadonlyArray<Box> =>
  Option.match(at(bytes, trak, "mdia", "minf", "stbl", "stsd"), {
    onNone: () => [],
    onSome: (stsd) => boxes(bytes, stsd.start + 8, stsd.end),
  });

const videoTrack = (bytes: Uint8Array, id: number, trak: Box, { codecId, box }: Entry): Track => {
  const codedSize = positive(be16(bytes, box.start + 24), be16(bytes, box.start + 26));
  const shown = Option.map(at(bytes, trak, "tkhd"), (tkhd) => display(bytes, tkhd));
  const rotation = Option.match(shown, {
    onNone: () => 0 as const,
    onSome: (state) => state.rotation,
  });
  const upright = Option.orElse(
    Option.flatMap(shown, (state) => state.size),
    () => codedSize,
  );
  return Track.Video({
    id,
    codec: codecOf(codecId),
    codecId,
    codedSize,
    displayedSize:
      rotation % 180 === 0
        ? upright
        : Option.map(upright, (size) => Geometry.size(size.height, size.width)),
    rotation,
  });
};

const audioTrack = (bytes: Uint8Array, id: number, { codecId, box }: Entry): Track => {
  // QuickTime's second version moved both fields and widened them.
  const isV2 = be16(bytes, box.start + 8) === 2 && box.end >= box.start + 44;
  const rate = isV2
    ? new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getFloat64(box.start + 32)
    : be32(bytes, box.start + 24) / 0x1_0000;
  const channels = isV2 ? be32(bytes, box.start + 40) : be16(bytes, box.start + 16);
  return Track.Audio({
    id,
    codec: codecOf(codecId),
    codecId,
    channels: channels > 0 ? Option.some(channels) : Option.none(),
    sampleRate: Number.isFinite(rate) && rate > 0 ? Option.some(rate) : Option.none(),
  });
};

const LOCATION_KEY = /location|gps/i;

// Whether a track that is neither picture nor sound can say where the camera
// was. An iPhone's lists what it holds; an action camera's or a drone's does not.
const mayHoldLocation = (bytes: Uint8Array, trak: Box, hdlr: Box): boolean =>
  ascii(bytes, hdlr.start + 8, 4) === "meta"
    ? sampleEntries(bytes, trak).some(
        (entry) =>
          entry.type !== "mebx" ||
          LOCATION_KEY.test(ascii(bytes, entry.start, entry.end - entry.start)),
      )
    : ascii(bytes, hdlr.start + 20, hdlr.end - hdlr.start - 20).includes("DJI");

const readTrack = (bytes: Uint8Array, trak: Box): Track => {
  const id = Option.match(at(bytes, trak, "tkhd"), {
    onNone: () => 0,
    onSome: (tkhd) => be32(bytes, tkhd.start + (bytes[tkhd.start] === 1 ? 20 : 12)),
  });
  const entry = Option.map(Array.head(sampleEntries(bytes, trak)), (box) => ({
    codecId: box.type,
    box,
  }));
  const hdlr = at(bytes, trak, "mdia", "hdlr");
  const handler = Option.map(hdlr, (box) => ascii(bytes, box.start + 8, 4));
  return entry.pipe(
    Option.filter(() => Option.contains(handler, "vide")),
    Option.map((found) => videoTrack(bytes, id, trak, found)),
    Option.orElse(() =>
      Option.contains(handler, "soun")
        ? Option.map(entry, (found) => audioTrack(bytes, id, found))
        : Option.none(),
    ),
    Option.getOrElse(() =>
      Track.Other({
        id,
        codecId: Option.match(entry, { onNone: () => "", onSome: ({ codecId }) => codecId }),
        mayHoldLocation: Option.exists(hdlr, (box) => mayHoldLocation(bytes, trak, box)),
      }),
    ),
  );
};

export const movieTracks = (bytes: Uint8Array, moov: Box): ReadonlyArray<Track> =>
  childrenOf(bytes, moov)
    .filter((box) => box.type === "trak")
    .map((trak) => readTrack(bytes, trak));

// --- metadata --------------------------------------------------------------------

// The boxes inside a `meta`, which has a version in MP4 and none in QuickTime.
const metaChildren = (bytes: Uint8Array, meta: Box): ReadonlyArray<Box> =>
  boxes(bytes, meta.start + (ascii(bytes, meta.start + 4, 4) === "hdlr" ? 0 : 4), meta.end);

interface MetaItem {
  /** Its name, for Apple's `keys`, or else its four-character code. */
  readonly key: string;
  readonly box: Box;
  readonly value: Option.Option<Uint8Array>;
}

// A `meta`'s values. Apple numbers them, from 1, by their place in `keys`.
const metaItems = (bytes: Uint8Array, meta: Box): ReadonlyArray<MetaItem> => {
  const children = metaChildren(bytes, meta);
  const named = (type: string) => Array.findFirst(children, (box) => box.type === type);
  const keys = Option.match(named("keys"), {
    onNone: () => [],
    onSome: (box) =>
      boxes(bytes, box.start + 8, box.end).map((key) =>
        ascii(bytes, key.start, key.end - key.start),
      ),
  });
  return Option.match(named("ilst"), {
    onNone: () => [],
    onSome: (ilst) =>
      childrenOf(bytes, ilst).map((box) => ({
        key: Option.getOrElse(Array.get(keys, be32(bytes, box.at + 4) - 1), () => box.type),
        box,
        // After the value's type and locale.
        value: Option.map(at(bytes, box, "data"), (data) =>
          bytes.subarray(data.start + 8, data.end),
        ),
      })),
  });
};

// Where metadata can hang: on the movie, or on one of its tracks.
const holders = (bytes: Uint8Array, moov: Box): ReadonlyArray<Box> =>
  Array.flatMap([moov, ...childrenOf(bytes, moov).filter((box) => box.type === "trak")], (box) => [
    box,
    ...childrenOf(bytes, box).filter((child) => child.type === "udta"),
  ]);

const entriesOf = (bytes: Uint8Array, moov: Box) => {
  const children = Array.flatMap(holders(bytes, moov), (box) => childrenOf(bytes, box));
  return {
    children,
    items: Array.flatMap(
      children.filter((box) => box.type === "meta"),
      (meta) => metaItems(bytes, meta),
    ),
  };
};

const ISO_6709 =
  /^([+-])(\d{2})(\d{2})?(\d{2})?(\.\d+)?([+-])(\d{3})(\d{2})?(\d{2})?(\.\d+)?([+-]\d+(?:\.\d+)?)?/;

// Degrees, then minutes and seconds when present; the fraction is of the last.
const angle = (sign = "+", degrees = "", minutes = "", seconds = "", fraction = ""): number => {
  const [digits, message, text] =
    seconds !== ""
      ? [degrees, minutes, seconds + fraction]
      : minutes !== ""
        ? [degrees, minutes + fraction, "0"]
        : [degrees + fraction, "0", "0"];
  return (sign === "-" ? -1 : 1) * (Number(digits) + Number(message) / 60 + Number(text) / 3600);
};

const position = (
  latitude: number,
  longitude: number,
  altitude: Option.Option<number>,
): Option.Option<Position> =>
  Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? Option.some({ latitude, longitude, altitude })
    : Option.none();

/** Reads a position written as ISO 6709, such as `-33.8688+151.2093+012.000/`. */
export const parseIso6709 = (text: string): Option.Option<Position> =>
  Option.flatMap(Option.fromNullishOr(ISO_6709.exec(text.trim())), (match) =>
    position(
      angle(match[1], match[2], match[3], match[4], match[5]),
      angle(match[6], match[7], match[8], match[9], match[10]),
      Option.map(Option.fromUndefinedOr(match[11]), Number),
    ),
  );

// 3GPP's `loci`: a name, a role, then three fixed-point numbers.
const parseLoci = (bytes: Uint8Array, box: Box): Option.Option<Position> => {
  const name = box.start + 6;
  const isUtf16 = startsWith(bytes, [0xfe, 0xff], name);
  const end = isUtf16
    ? Option.getOrElse(
        scan(name, (total) =>
          total >= box.end || be16(bytes, total) === 0 ? Option.some(total + 2) : total + 2,
        ),
        () => box.end,
      )
    : bytes.indexOf(0, name) + 1;
  const numbers = end + 1;
  return end <= name || numbers + 12 > box.end
    ? Option.none()
    : position(
        fixed(bytes, numbers + 4),
        fixed(bytes, numbers),
        Option.some(fixed(bytes, numbers + 8)),
      );
};

const XYZ = "\u00a9xyz";
const DAY = "\u00a9day";

// A QuickTime text atom: its length and language, then the text.
const userText = (bytes: Uint8Array, box: Box): string =>
  decodeText(
    bytes.subarray(box.start + 4, Math.min(box.end, box.start + 4 + be16(bytes, box.start))),
  );

const textOf = (item: MetaItem): Option.Option<string> => Option.map(item.value, decodeText);

/** Where the video was taken, from Apple's keys, the user data or 3GPP's box. */
export const readLocation = (bytes: Uint8Array, moov: Box): Option.Option<Position> => {
  const { children, items } = entriesOf(bytes, moov);
  return Array.findFirst(items, (item) =>
    item.key.endsWith("location.ISO6709") || item.key === XYZ
      ? Option.flatMap(textOf(item), parseIso6709)
      : Option.none(),
  ).pipe(
    Option.orElse(() =>
      Array.findFirst(children, (box) =>
        box.type === XYZ ? parseIso6709(userText(bytes, box)) : Option.none(),
      ),
    ),
    Option.orElse(() =>
      Array.findFirst(children, (box) =>
        box.type === "loci" ? parseLoci(bytes, box) : Option.none(),
      ),
    ),
  );
};

/** The creation dates written as text, which can carry the local time and its offset. */
export const creationTexts = (bytes: Uint8Array, moov: Box): ReadonlyArray<string> => {
  const { children, items } = entriesOf(bytes, moov);
  return [
    ...Array.getSomes(
      items
        .filter((item) => item.key.endsWith("quicktime.creationdate") || item.key === DAY)
        .map(textOf),
    ),
    ...children.filter((box) => box.type === DAY).map((box) => userText(bytes, box)),
  ];
};

// --- fragments -------------------------------------------------------------------

export const isFragmented = (bytes: Uint8Array, moov: Box): boolean =>
  Option.isSome(at(bytes, moov, "mvex"));

interface TrackTiming {
  readonly id: number;
  readonly timescale: number;
  /** How long a sample lasts where a fragment does not say. */
  readonly sampleDuration: number;
}

/** What it takes to time a fragment, by track. */
export const timings = (bytes: Uint8Array, moov: Box): ReadonlyArray<TrackTiming> => {
  const defaults = Option.match(at(bytes, moov, "mvex"), {
    onNone: () => [],
    onSome: (mvex) => childrenOf(bytes, mvex).filter((box) => box.type === "trex"),
  });
  return childrenOf(bytes, moov)
    .filter((box) => box.type === "trak")
    .map((trak) => {
      const { id } = readTrack(bytes, trak);
      return {
        id,
        timescale: Option.match(at(bytes, trak, "mdia", "mdhd"), {
          onNone: () => 0,
          onSome: (mdhd) => readHeader(bytes, mdhd).timescale,
        }),
        sampleDuration: Option.match(
          Array.findFirst(defaults, (trex) => be32(bytes, trex.start + 4) === id),
          { onNone: () => 0, onSome: (trex) => be32(bytes, trex.start + 12) },
        ),
      };
    });
};

const flagsOf = (bytes: Uint8Array, box: Box): number => be32(bytes, box.start) % 0x100_0000;
const width = (flags: number, ...bits: ReadonlyArray<number>): number =>
  bits.filter((bit) => (flags & bit) !== 0).length * 4;

// The total duration of the samples in a `trun`.
const runDuration = (bytes: Uint8Array, trun: Box, sampleDuration: number): number => {
  const flags = flagsOf(bytes, trun);
  const count = be32(bytes, trun.start + 4);
  if ((flags & 0x100) === 0) {
    return count * sampleDuration;
  }
  const first = trun.start + 8 + width(flags, 0x1, 0x4);
  const stride = width(flags, 0x100, 0x200, 0x400, 0x800);
  const present = Math.min(count, Math.floor((trun.end - first) / stride));
  return Array.reduce(
    Array.makeBy(Math.max(0, present), (index) => first + index * stride),
    0,
    (sum, sample) => sum + be32(bytes, sample),
  );
};

/** When the latest track in a fragment (`moof`) ends, in seconds. */
export const fragmentEnd = (
  bytes: Uint8Array,
  moof: Box,
  tracks: ReadonlyArray<TrackTiming>,
): number =>
  Array.reduce(
    childrenOf(bytes, moof).filter((box) => box.type === "traf"),
    0,
    (latest, traf) => {
      const children = childrenOf(bytes, traf);
      const tfhd = Array.findFirst(children, (box) => box.type === "tfhd");
      const tfdt = Array.findFirst(children, (box) => box.type === "tfdt");
      const timing = Option.flatMap(tfhd, (box) =>
        Array.findFirst(
          tracks,
          ({ id, timescale }) => id === be32(bytes, box.start + 4) && timescale > 0,
        ),
      );
      return Option.match(Option.all({ tfhd, tfdt, timing }), {
        onNone: () => latest,
        onSome: (found) => {
          const flags = flagsOf(bytes, found.tfhd);
          const own = found.tfhd.start + 8 + ((flags & 0x1) === 0 ? 0 : 8) + width(flags, 0x2);
          const sampleDuration =
            (flags & 0x8) === 0 ? found.timing.sampleDuration : be32(bytes, own);
          const start =
            bytes[found.tfdt.start] === 1
              ? be64(bytes, found.tfdt.start + 4)
              : be32(bytes, found.tfdt.start + 4);
          const length = children
            .filter((box) => box.type === "trun")
            .reduce((sum, trun) => sum + runDuration(bytes, trun, sampleDuration), 0);
          return Math.max(latest, (start + length) / found.timing.timescale);
        },
      });
    },
  );

// --- removing the location ---------------------------------------------------------

// Blanks a box without moving anything after it: `free` is a box to skip.
const blank = (bytes: Uint8Array, box: Box, base: number): Patch => ({
  offset: base + box.at + 4,
  bytes: concat([
    asciiBytes("free"),
    bytes.subarray(box.at + 8, box.start),
    new Uint8Array(box.end - box.start),
  ]),
});

const XMP_UUID = [
  0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac,
];

/** Whether a `uuid` box holds an XMP packet. */
export const isXmpBox = (bytes: Uint8Array, box: Box): boolean =>
  box.type === "uuid" && startsWith(bytes, XMP_UUID, box.start);

/** Removes the location from an XMP box, or the whole packet where that is not safe. */
export const cleanXmp = (bytes: Uint8Array, box: Box, base: number): ReadonlyArray<Patch> => {
  const start = box.start + (box.type === "uuid" ? XMP_UUID.length : 0);
  const packet = bytes.subarray(start, box.end);
  return Option.match(
    // The edit only removes, except that text which was not UTF-8 can grow.
    Option.filter(Xmp.withoutLocation(packet), (edited) => edited.length <= packet.length),
    {
      onNone: () => [blank(bytes, box, base)],
      onSome: (edited) => {
        if (edited === packet) {
          return [];
        }
        // XML allows spaces after the packet.
        const padded = new Uint8Array(packet.length).fill(0x20);
        padded.set(edited);
        return [{ offset: base + start, bytes: padded }];
      },
    },
  );
};

const table = (bytes: Uint8Array, box: Box, header: number, stride: number) => {
  const count = be32(bytes, box.start + header - 4);
  const present = Math.max(0, Math.floor((box.end - box.start - header) / stride));
  return Array.makeBy(Math.min(count, present), (index) => box.start + header + index * stride);
};

// Where a track's samples are in the file, a chunk at a time. `None` when the
// tables that say so are missing, or point to another file.
const sampleRanges = (bytes: Uint8Array, trak: Box): Option.Option<ReadonlyArray<Range>> =>
  Option.gen(function* () {
    const dref = yield* at(bytes, trak, "mdia", "minf", "dinf", "dref");
    if (boxes(bytes, dref.start + 8, dref.end).some((box) => flagsOf(bytes, box) !== 1)) {
      return yield* Option.none();
    }
    const stbl = yield* at(bytes, trak, "mdia", "minf", "stbl");
    const stsz = yield* findBox(bytes, stbl.start, stbl.end, "stsz");
    const stsc = yield* findBox(bytes, stbl.start, stbl.end, "stsc");
    const isLong = Option.isNone(findBox(bytes, stbl.start, stbl.end, "stco"));
    const offsets = yield* findBox(bytes, stbl.start, stbl.end, isLong ? "co64" : "stco");
    const fixedSize = be32(bytes, stsz.start + 4);
    const samples = be32(bytes, stsz.start + 8);
    const sizes = fixedSize === 0 ? table(bytes, stsz, 12, 4) : [];
    // Each entry says how many samples the chunks from its first one on hold.
    const groups = table(bytes, stsc, 8, 12).map((entry) => ({
      first: be32(bytes, entry) - 1,
      perChunk: be32(bytes, entry + 4),
    }));
    const chunks = table(bytes, offsets, 8, isLong ? 8 : 4);
    const start = { sample: 0, group: 0 };
    const [, ranges] = Array.mapAccum(chunks, start, ({ sample, group }, entry, chunk) => {
      const next = groups[group + 1]?.first === chunk ? group + 1 : group;
      const end = Math.min(samples, sample + (groups[next]?.perChunk ?? 0));
      const length =
        fixedSize === 0
          ? sizes.slice(sample, end).reduce((sum, size) => sum + be32(bytes, size), 0)
          : (end - sample) * fixedSize;
      const offset = isLong ? be64(bytes, entry) : be32(bytes, entry);
      return [
        { sample: end, group: next },
        { offset, length },
      ] as const;
    });

    return ranges;
  });

export interface Removal {
  readonly patches: ReadonlyArray<Patch>;
  /** Media samples to overwrite with zeroes. */
  readonly samples: ReadonlyArray<Range>;
}

/**
 * How to remove every location from the movie's description, and the tracks
 * that record one over time. `None` when such a track's samples cannot be found.
 * `base` is where `bytes` starts in the file.
 */
export const withoutLocation = (
  bytes: Uint8Array,
  moov: Box,
  base: number,
): Option.Option<Removal> => {
  const located = childrenOf(bytes, moov).filter(
    (box) =>
      box.type === "trak" &&
      Track.$match(readTrack(bytes, box), {
        Video: () => false,
        Audio: () => false,
        Other: (track) => track.mayHoldLocation,
      }),
  );
  if (Array.isReadonlyArrayNonEmpty(located) && isFragmented(bytes, moov)) {
    return Option.none();
  }
  const { children, items } = entriesOf(bytes, moov);
  const isInside = (box: Box) => located.some((trak) => box.at > trak.at && box.end <= trak.end);
  return Option.map(
    Option.all(located.map((trak) => sampleRanges(bytes, trak))),
    (samples): Removal => ({
      samples: Array.flatten(samples),
      patches: [
        ...located.map((trak) => blank(bytes, trak, base)),
        ...items
          .filter((item) => LOCATION_KEY.test(item.key) || item.key === XYZ)
          .map((item) => item.box)
          .concat(children.filter((box) => box.type === XYZ || box.type === "loci"))
          .filter((box) => !isInside(box))
          .map((box) => blank(bytes, box, base)),
        ...children
          .filter((box) => (box.type === "XMP_" || isXmpBox(bytes, box)) && !isInside(box))
          .flatMap((box) => cleanXmp(bytes, box, base)),
      ],
    }),
  );
};
