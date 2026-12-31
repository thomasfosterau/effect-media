import { assert, describe, it } from "@effect/vitest";
import { assertNone } from "@effect/vitest/utils";
import * as HashMap from "effect/HashMap";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Exif from "../src/Exif.ts";
import { crc32 } from "../src/internal/bytes.ts";
import * as Containers from "../src/internal/containers.ts";

const some = <A>(option: Option.Option<A>): A =>
  Option.match(option, { onNone: () => assert.fail("expected Some"), onSome: (value) => value });

// --- a small TIFF writer for fixtures -------------------------------------------

interface Field {
  readonly tag: number;
  /** TIFF field type: 2 ASCII, 3 SHORT, 4 LONG, 5 RATIONAL, 7 UNDEFINED, 10 SRATIONAL. */
  readonly type: number;
  /** Text for ASCII; numbers otherwise, as numerator/denominator pairs for rationals. */
  readonly value: string | ReadonlyArray<number>;
}

interface Layout {
  readonly ifd0: ReadonlyArray<Field>;
  readonly exif?: ReadonlyArray<Field>;
  readonly gps?: ReadonlyArray<Field>;
  readonly ifd1?: ReadonlyArray<Field>;
  readonly thumbnail?: ReadonlyArray<number>;
}

const field = (tag: number, type: number, value: string | ReadonlyArray<number>): Field => ({
  tag,
  type,
  value,
});

// A field's TIFF count: bytes for text (with its NUL), pairs for rationals, else values.
const count = ({ type, value }: Field) =>
  Predicate.isString(value)
    ? new TextEncoder().encode(value).length + 1
    : type === 5 || type === 10
      ? value.length / 2
      : value.length;

const tiff = (layout: Layout, little = true): Uint8Array => {
  const u16 = (total: number) => (little ? [total & 0xff, total >> 8] : [total >> 8, total & 0xff]);
  const u32 = (total: number) =>
    little
      ? [...u16(total & 0xffff), ...u16(total >>> 16)]
      : [...u16(total >>> 16), ...u16(total & 0xffff)];
  const valueBytes = ({ type, value }: Field): Array<number> => {
    if (Predicate.isString(value)) {
      return [...globalThis.Array.from(new TextEncoder().encode(value)), 0];
    }
    if (type === 3) {
      return value.flatMap(u16);
    }
    return type === 7 ? [...value] : value.flatMap((total) => u32(total >>> 0));
  };

  // Sizes first, so that pointers can be filled in when writing.
  const blockSize = (fields: ReadonlyArray<Field>) =>
    2 +
    fields.length * 12 +
    4 +
    fields.reduce((sum, value) => {
      const length = valueBytes(value).length;
      return sum + (length > 4 ? length : 0);
    }, 0);
  const pointerCount = (layout.exif ? 1 : 0) + (layout.gps ? 1 : 0);
  const ifd0Size = blockSize(layout.ifd0) + pointerCount * 12;
  const exifAt = 8 + ifd0Size;
  const gpsAt = exifAt + (layout.exif ? blockSize(layout.exif) : 0);
  const ifd1At = gpsAt + (layout.gps ? blockSize(layout.gps) : 0);
  const thumbFields = layout.thumbnail ? 2 : 0;
  const ifd1Size = layout.ifd1 ? blockSize(layout.ifd1) + thumbFields * 12 : 0;
  const thumbAt = ifd1At + ifd1Size;

  const out: Array<number> = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8)];
  const writeIfd = (at: number, fields: ReadonlyArray<Field>, next: number) => {
    const sorted = Array.sort(
      fields,
      Order.mapInput(Order.Number, (value: Field) => value.tag),
    );
    // Values over 4 bytes go after the entries and the next-directory offset.
    const dataStart = at + 2 + sorted.length * 12 + 4;
    const { entries, overflow } = sorted.reduce(
      (acc, value) => {
        const bytes = valueBytes(value);
        const header = [...u16(value.tag), ...u16(value.type), ...u32(count(value))];
        return bytes.length > 4
          ? {
              entries: [...acc.entries, ...header, ...u32(dataStart + acc.overflow.length)],
              overflow: [...acc.overflow, ...bytes],
            }
          : {
              entries: [
                ...acc.entries,
                ...header,
                ...bytes,
                ...globalThis.Array.from({ length: 4 - bytes.length }, () => 0),
              ],
              overflow: acc.overflow,
            };
      },
      { entries: Array.empty<number>(), overflow: Array.empty<number>() },
    );
    out.push(...u16(sorted.length), ...entries, ...u32(next), ...overflow);
  };
  writeIfd(
    8,
    [
      ...layout.ifd0,
      ...(layout.exif ? [field(0x8769, 4, [exifAt])] : []),
      ...(layout.gps ? [field(0x8825, 4, [gpsAt])] : []),
    ],
    layout.ifd1 ? ifd1At : 0,
  );
  if (layout.exif) writeIfd(exifAt, layout.exif, 0);
  if (layout.gps) writeIfd(gpsAt, layout.gps, 0);
  if (layout.ifd1) {
    const thumb = layout.thumbnail
      ? [field(0x0201, 4, [thumbAt]), field(0x0202, 4, [layout.thumbnail.length])]
      : [];
    writeIfd(ifd1At, [...layout.ifd1, ...thumb], 0);
  }
  if (layout.thumbnail) out.push(...layout.thumbnail);
  return Uint8Array.from(out);
};

const ascii = (text: string): Array<number> =>
  globalThis.Array.from(text, (character) => character.charCodeAt(0));
const be16 = (total: number) => [total >> 8, total & 0xff];
const be32 = (total: number) => [...be16(total >>> 16), ...be16(total & 0xffff)];
const le32 = (total: number) => [
  total & 0xff,
  (total >> 8) & 0xff,
  (total >> 16) & 0xff,
  total >>> 24,
];

const jpeg = (payload: Uint8Array): Uint8Array => {
  const app1 = [...ascii("Exif"), 0, 0, ...payload];
  return Uint8Array.from([
    0xff,
    0xd8,
    // An APP0 (JFIF) segment and an XMP APP1 segment come first.
    0xff,
    0xe0,
    0,
    4,
    0,
    0,
    0xff,
    0xe1,
    ...be16(2 + 4),
    ...ascii("http"),
    0xff,
    0xe1,
    ...be16(2 + app1.length),
    ...app1,
    0xff,
    0xda,
    0,
    2,
  ]);
};

const box = (type: string, ...payload: ReadonlyArray<ReadonlyArray<number>>): Array<number> => {
  const body = payload.flat();
  return [...be32(8 + body.length), ...ascii(type), ...body];
};

const sample = tiff({
  ifd0: [
    field(Exif.Tag.Make, 2, "Fujifilm"),
    field(Exif.Tag.Model, 2, "X-T5"),
    field(Exif.Tag.Orientation, 3, [6]),
    field(Exif.Tag.Artist, 2, "Zoë"),
  ],
  exif: [
    field(Exif.Tag.ExposureTime, 5, [1, 250]),
    field(Exif.Tag.FNumber, 5, [28, 10]),
    field(Exif.Tag.PhotographicSensitivity, 3, [400]),
    field(Exif.Tag.DateTimeOriginal, 2, "2024:05:01 14:30:00"),
    field(Exif.Tag.SubSecTimeOriginal, 2, "25"),
    field(Exif.Tag.OffsetTimeOriginal, 2, "+10:00"),
  ],
  gps: [
    field(Exif.Tag.GPSLatitudeRef, 2, "S"),
    field(Exif.Tag.GPSLatitude, 5, [33, 1, 52, 1, 1890, 100]),
    field(Exif.Tag.GPSLongitudeRef, 2, "E"),
    field(Exif.Tag.GPSLongitude, 5, [151, 1, 12, 1, 3600, 100]),
    field(Exif.Tag.GPSAltitudeRef, 7, [1]),
    field(Exif.Tag.GPSAltitude, 5, [5, 1]),
  ],
  ifd1: [field(0x0103, 3, [6])],
  thumbnail: [0xff, 0xd8, 0xff, 0xd9],
});

const pngChunk = (type: string, data: ReadonlyArray<number>) => [
  ...be32(data.length),
  ...ascii(type),
  ...data,
  0,
  0,
  0,
  0,
];

const png = (exif: Option.Option<ReadonlyArray<number>>): Uint8Array =>
  Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...pngChunk(
      "IHDR",
      globalThis.Array.from({ length: 13 }, () => 0),
    ),
    ...Option.match(exif, { onNone: () => [], onSome: (data) => pngChunk("eXIf", data) }),
    ...pngChunk("IDAT", [1, 2, 3]),
    ...pngChunk("IEND", []),
  ]);

const riff = (...chunks: ReadonlyArray<readonly [string, ReadonlyArray<number>]>): Uint8Array => {
  const body = [
    ...ascii("WEBP"),
    ...chunks.flatMap(([type, data]) =>
      ascii(type).concat(le32(data.length), data, data.length % 2 === 0 ? [] : [0]),
    ),
  ];
  return Uint8Array.from([...ascii("RIFF"), ...le32(body.length), ...body]);
};

// A lossless WebP image chunk of 300×200 with alpha: the VP8L signature, then
// width − 1 and height − 1 in 14 bits each, then the alpha bit.
const vp8l = (): readonly [string, ReadonlyArray<number>] => {
  const bits = 299 | (199 << 14) | (1 << 28);
  return ["VP8L", [0x2f, ...le32(bits), 0, 0, 0]];
};

// A HEIF whose Exif item lives in `idat`, with `room` bytes for it.
// A HEIF whose Exif item (with `room` bytes) and optional XMP item live in `idat`.
const heif = (
  payload: ReadonlyArray<number>,
  room = payload.length + 4,
  xmp: ReadonlyArray<number> = [],
): Uint8Array => {
  const ftyp = box("ftyp", ascii("heic"), [0, 0, 0, 0], ascii("mif1"));
  const item = [
    ...be32(0),
    ...payload,
    ...globalThis.Array.from({ length: room - payload.length - 4 }, () => 0),
  ];
  const hasXmp = Array.isReadonlyArrayNonEmpty(xmp);
  const infe = (id: number, type: string, contentType = "") =>
    box("infe", [2, 0, 0, 0], be16(id), [0, 0], ascii(type), [0], [...ascii(contentType), 0]);
  const iinf = box(
    "iinf",
    [0, 0, 0, 0],
    be16(hasXmp ? 3 : 2),
    infe(1, "hvc1"),
    infe(2, "Exif"),
    hasXmp ? infe(3, "mime", "application/rdf+xml") : [],
  );
  // iloc version 1, 4-byte offsets and lengths, no base offset; metadata items use idat.
  const iloc = box(
    "iloc",
    [1, 0, 0, 0],
    [0x44, 0x00],
    be16(hasXmp ? 3 : 2),
    [...be16(1), 0, 0, 0, 0, ...be16(1), ...be32(0), ...be32(1)],
    [...be16(2), 0, 1, 0, 0, ...be16(1), ...be32(1), ...be32(item.length)],
    hasXmp
      ? [...be16(3), 0, 1, 0, 0, ...be16(1), ...be32(1 + item.length), ...be32(xmp.length)]
      : [],
  );
  const idat = box("idat", [0xaa], item, xmp);
  const meta = box(
    "meta",
    [0, 0, 0, 0],
    box(
      "hdlr",
      globalThis.Array.from({ length: 24 }, () => 0),
    ),
    iinf,
    iloc,
    idat,
  );
  return Uint8Array.from([...ftyp, ...meta]);
};

const jxlCodestream = [0xff, 0x0a, 1, 2, 3];

const jxl = (exif: Option.Option<ReadonlyArray<number>>): Uint8Array =>
  Uint8Array.from([
    ...box("JXL ", [0x0d, 0x0a, 0x87, 0x0a]),
    ...box("ftyp", ascii("jxl "), [0, 0, 0, 0], ascii("jxl ")),
    ...Option.match(exif, { onNone: () => [], onSome: (data) => box("Exif", be32(0), data) }),
    ...box("jxlc", jxlCodestream),
  ]);

// --- XMP fixtures ------------------------------------------------------------------

const xmpPacket = ascii(
  `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
    `<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" ` +
    `xmlns:e="http://ns.adobe.com/exif/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" ` +
    `xmp:Rating="5" e:GPSLatitude="33,52.315S" photoshop:City='Sydney'>` +
    `<e:GPSLongitude>151,12.6E</e:GPSLongitude><e:GPSVersionID/><e:ExposureTime>1/250</e:ExposureTime>` +
    `</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`,
);

const xmpOf = (bytes: Uint8Array): Option.Option<string> =>
  Option.map(Option.flatten(Containers.find(bytes).xmp), (packet) =>
    String.fromCharCode(...packet),
  );

const assertLocationFree = (xmp: Option.Option<string>) => {
  const text = some(xmp);
  assert.include(text, `xmp:Rating="5"`);
  assert.include(text, "<e:ExposureTime>1/250</e:ExposureTime>");
  assert.notInclude(text, "GPS");
  assert.notInclude(text, "Sydney");
};

const XMP_NS = [...ascii("http://ns.adobe.com/xap/1.0/"), 0];

const jpegWithXmp = (exif: Uint8Array, xmp: ReadonlyArray<number>): Uint8Array => {
  const file = jpeg(exif);
  const segment = [0xff, 0xe1, ...be16(2 + XMP_NS.length + xmp.length), ...XMP_NS, ...xmp];
  // After SOI and APP0.
  return Uint8Array.from([...file.subarray(0, 8), ...segment, ...file.subarray(8)]);
};

const itxt = (text: ReadonlyArray<number>, compressed = false) =>
  pngChunk("iTXt", [...ascii("XML:com.adobe.xmp"), 0, compressed ? 1 : 0, 0, 0, 0, ...text]);

const pngWithXmp = (chunk: ReadonlyArray<number>): Uint8Array => {
  const file = png(Option.some([...sample]));
  // After the signature and IHDR (8 + 25 bytes).
  return Uint8Array.from([...file.subarray(0, 33), ...chunk, ...file.subarray(33)]);
};

const assertSample = (exif: Option.Option<Exif.Exif>) => {
  const value = some(exif);
  assert.deepStrictEqual(Exif.orientation(value), Option.some(6));
  assert.deepStrictEqual(Exif.make(value), Option.some("Fujifilm"));
};

const written = (result: Result.Result<Uint8Array, Exif.WriteError>): Uint8Array =>
  Result.match(result, {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (bytes) => bytes,
  });

// The VP8X header's flags byte in a WebP file.
const flags = (bytes: Uint8Array) => bytes[20] ?? 0;

// Up to eight byte overwrites, each at an offset taken modulo the file's length.
const Edits = Schema.Array(
  Schema.Tuple([
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 })),
  ]),
).check(Schema.isMaxLength(8));

// One file per container and metadata kind the parsers read.
const corruptible = (): ReadonlyArray<Uint8Array> => [
  jpeg(sample),
  png(Option.some([...sample])),
  jpegWithXmp(sample, xmpPacket),
  pngWithXmp(itxt(xmpPacket)),
  riff(vp8l(), ["EXIF", [...sample]], ["XMP ", xmpPacket]),
];

const segment = (marker: number, payload: ReadonlyArray<number>) => [
  0xff,
  marker,
  ...be16(2 + payload.length),
  ...payload,
];
const exifSegment = (data: Uint8Array) => segment(0xe1, [...ascii("Exif"), 0, 0, ...data]);
// SOI, the segments, a scan holding a stuffed 0xFF, EOI, then whatever follows.
const jpegOf = (
  segments: ReadonlyArray<ReadonlyArray<number>>,
  trailer: ReadonlyArray<number> = [],
) =>
  Uint8Array.from([
    0xff,
    0xd8,
    ...segments.flat(),
    0xff,
    0xda,
    0,
    2,
    0x12,
    0xff,
    0x00,
    0x34,
    0xff,
    0xd9,
    ...trailer,
  ]);
const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);

// Follows a file's index, as a viewer does.
const listed = (bytes: Uint8Array, little = false) => {
  const at = text(bytes).indexOf("MPF") + 4;
  const view = new DataView(bytes.buffer, bytes.byteOffset + at);
  const images = view.getUint32(14, little) / 16;
  return Array.makeBy(images, (index) => {
    const size = view.getUint32(26 + index * 16 + 4, little);
    const offset = index === 0 ? -at : view.getUint32(26 + index * 16 + 8, little);
    return bytes.subarray(at + offset, at + offset + size);
  });
};

describe("Exif", () => {
  it("reads typed fields from a TIFF payload", () => {
    const exif = some(Exif.fromTiff(sample));
    assert.isTrue(exif.littleEndian);
    assert.deepStrictEqual(Exif.make(exif), Option.some("Fujifilm"));
    assert.deepStrictEqual(Exif.model(exif), Option.some("X-T5"));
    assert.deepStrictEqual(Exif.artist(exif), Option.some("Zoë"));
    assert.deepStrictEqual(Exif.orientation(exif), Option.some(6));
    assert.deepStrictEqual(Exif.exposureTime(exif), Option.some(1 / 250));
    assert.deepStrictEqual(Exif.fNumber(exif), Option.some(2.8));
    assert.deepStrictEqual(Exif.iso(exif), Option.some(400));
    assertNone(Exif.lensModel(exif));
    assert.deepStrictEqual(
      Exif.captureTime(exif),
      Option.some({
        local: "2024-05-01T14:30:00.25",
        offset: Option.some("+10:00"),
      }),
    );
    assert.deepStrictEqual(exif.thumbnail, Option.some(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])));
  });

  it("converts GPS coordinates to signed decimal degrees", () => {
    const { latitude, longitude, altitude } = some(Exif.location(some(Exif.fromTiff(sample))));
    assert.closeTo(latitude, -(33 + 52 / 60 + 18.9 / 3600), 1e-9);
    assert.closeTo(longitude, 151 + 12 / 60 + 36 / 3600, 1e-9);
    assert.deepStrictEqual(altitude, Option.some(-5));
  });

  it("reads big-endian data and drops directory pointers", () => {
    const exif = some(
      Exif.fromTiff(tiff({ ifd0: [field(Exif.Tag.Orientation, 3, [3])], exif: [] }, false)),
    );
    assert.isFalse(exif.littleEndian);
    assert.deepStrictEqual(Exif.orientation(exif), Option.some(3));
    assertNone(Exif.get(exif, "ifd0", 0x8769));
    assert.isTrue(HashMap.has(exif.directories, "exif"));
  });

  it("gives raw values with get", () => {
    const exif = some(Exif.fromTiff(sample));
    assert.deepStrictEqual(
      Exif.get(exif, "exif", Exif.Tag.FNumber),
      Option.some(
        Exif.Value.Rationals({ signed: false, values: [{ numerator: 28, denominator: 10 }] }),
      ),
    );
    assert.deepStrictEqual(
      exif.pipe(Exif.get("gps", Exif.Tag.GPSAltitudeRef)),
      Option.some(Exif.Value.Bytes({ bytes: Uint8Array.from([1]) })),
    );
  });

  describe("finds EXIF in", () => {
    it("JPEG, after other APP segments", () => assertSample(Exif.read(jpeg(sample))));

    it("PNG", () => assertSample(Exif.read(png(Option.some([...sample])))));

    it("WebP, with or without an Exif header", () => {
      const header: readonly [string, ReadonlyArray<number>] = [
        "VP8X",
        globalThis.Array.from({ length: 10 }, () => 0),
      ];
      assertSample(Exif.read(riff(header, ["EXIF", [...sample]])));
      assertSample(Exif.read(riff(header, ["EXIF", [...ascii("Exif"), 0, 0, ...sample]])));
    });

    it("TIFF", () => assertSample(Exif.read(sample)));

    it("HEIF, through the meta box's item location", () =>
      assertSample(Exif.read(heif([...sample]))));

    it("JPEG XL, from its Exif box", () => assertSample(Exif.read(jxl(Option.some([...sample])))));
  });

  describe("tolerates", () => {
    it("files without EXIF", () => {
      assertNone(Exif.read(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2])));
      assertNone(Exif.read(Uint8Array.from(ascii("GIF89a"))));
      assertNone(Exif.read(new Uint8Array()));
    });

    it("truncation at every length", () => {
      const file = jpeg(sample);
      Array.makeBy(file.length, (length) =>
        assert.doesNotThrow(() => Exif.read(file.subarray(0, length))),
      );
    });

    // Corrupted, not just short: a count of 0xFFFF, an offset past the end, a loop.
    it.prop(
      "any corruption of a file, when reading or stripping",
      [Edits],
      ([edits]) => {
        Array.forEach(corruptible(), (file) => {
          const bytes = file.slice();
          Array.forEach(edits, ([at, value]) => {
            bytes[at % bytes.length] = value;
          });
          assert.doesNotThrow(() => Exif.read(bytes));
          assert.doesNotThrow(() => Exif.strip(bytes));
          assert.doesNotThrow(() => Exif.stripLocation(bytes));
        });
      },
      { arbitrary: { runs: 200 } },
    );

    it("directories that point at each other", () => {
      const bytes = tiff({ ifd0: [field(Exif.Tag.Orientation, 3, [8])], exif: [] });
      // Point the Exif directory back at IFD0.
      const view = new DataView(bytes.buffer);
      const ifd0Count = view.getUint16(8, true);
      const pointer = globalThis.Array.from(
        { length: ifd0Count },
        (_, index) => 10 + index * 12,
      ).find((at) => view.getUint16(at, true) === 0x8769);
      view.setUint32((pointer ?? 0) + 8, 8, true);
      const exif = some(Exif.fromTiff(bytes));
      assert.deepStrictEqual(Exif.orientation(exif), Option.some(8));
      assert.isFalse(HashMap.has(exif.directories, "exif"));
    });

    it("values out of range", () => {
      const exif = some(
        Exif.fromTiff(
          tiff({
            ifd0: [field(Exif.Tag.Orientation, 3, [9]), field(Exif.Tag.Make, 2, "   ")],
            exif: [field(Exif.Tag.DateTimeOriginal, 2, "0000:00:00 00:00:00")],
            gps: [
              field(Exif.Tag.GPSLatitude, 5, [91, 1, 0, 1, 0, 1]),
              field(Exif.Tag.GPSLongitude, 5, [0, 1, 0, 1, 0, 1]),
            ],
          }),
        ),
      );
      assertNone(Exif.orientation(exif));
      assertNone(Exif.make(exif));
      assertNone(Exif.captureTime(exif));
      assertNone(Exif.location(exif));
    });
  });

  describe("writing", () => {
    const original = some(Exif.fromTiff(sample));
    const edited = original.pipe(
      Exif.set("ifd0", Exif.Tag.Software, Exif.Value.Text({ value: "effect-media" })),
      Exif.withOrientation(1),
    );
    const assertEdited = (exif: Option.Option<Exif.Exif>) => {
      const value = some(exif);
      assert.deepStrictEqual(Exif.software(value), Option.some("effect-media"));
      assert.deepStrictEqual(Exif.orientation(value), Option.some(1));
      assert.deepStrictEqual(Exif.make(value), Option.some("Fujifilm"));
    };

    it("round-trips through toTiff in either byte order", () => {
      const big = some(Exif.fromTiff(tiff({ ifd0: [field(Exif.Tag.Make, 2, "Fujifilm")] }, false)));
      [original, big].forEach((exif) => {
        const again = some(Exif.fromTiff(Exif.toTiff(exif)));
        assert.strictEqual(again.littleEndian, exif.littleEndian);
        assert.deepStrictEqual(
          HashMap.toEntries(again.directories).map(([name, tags]) => [
            name,
            HashMap.toEntries(tags),
          ]),
          HashMap.toEntries(exif.directories).map(([name, tags]) => [
            name,
            HashMap.toEntries(tags),
          ]),
        );
        assert.deepStrictEqual(again.thumbnail, exif.thumbnail);
      });
      assert.deepStrictEqual(
        Exif.location(original),
        Exif.location(some(Exif.fromTiff(Exif.toTiff(original)))),
      );
    });

    it("keeps numeric field types and writes UTF-8 text", () => {
      const exif = some(Exif.fromTiff(Exif.toTiff(edited)));
      assert.deepStrictEqual(
        Exif.get(exif, "ifd0", Exif.Tag.Orientation),
        Option.some(Exif.Value.Numbers({ type: "short", values: [1] })),
      );
      assert.deepStrictEqual(Exif.artist(exif), Option.some("Zoë"));
    });

    it("edits tags and directories", () => {
      assertNone(Exif.make(Exif.remove(original, "ifd0", Exif.Tag.Make)));
      assertNone(Exif.location(Exif.removeDirectory(original, "gps")));
      const noThumbnail = Exif.removeDirectory(original, "ifd1");
      assertNone(noThumbnail.thumbnail);
      assertNone(some(Exif.fromTiff(Exif.toTiff(noThumbnail))).thumbnail);
      const noExif = Exif.removeDirectory(original, "exif");
      assert.isFalse(HashMap.has(noExif.directories, "interop"));
      assertNone(Exif.captureTime(noExif));
    });

    it("JPEG: replaces the segment and keeps the rest", () => {
      const file = jpeg(sample);
      const out = written(Exif.write(file, edited));
      assertEdited(Exif.read(out));
      // The image data after the start of scan is untouched.
      assert.deepStrictEqual(out.subarray(-4), file.subarray(-4));
      // APP0 stays first.
      assert.deepStrictEqual([...out.subarray(2, 4)], [0xff, 0xe0]);
      const stripped = written(Exif.strip(file));
      assertNone(Exif.read(stripped));
      assert.strictEqual(stripped.length, file.length - (2 + 2 + 6 + sample.length));
    });

    it("PNG: writes a valid eXIf chunk before the image data", () => {
      const out = written(Exif.write(png(Option.none()), edited));
      assertEdited(Exif.read(out));
      const at = out.indexOf(0x65); // "e" of eXIf
      const length = new DataView(out.buffer).getUint32(at - 4);
      const crc = new DataView(out.buffer).getUint32(at + 4 + length);
      assert.strictEqual(crc, crc32(out.subarray(at, at + 4 + length)));
      assertNone(Exif.read(written(Exif.strip(png(Option.some([...sample]))))));
    });

    it("WebP: adds a VP8X header to a simple file, and clears its flag on stripping", () => {
      const out = written(Exif.write(riff(vp8l()), edited));
      assertEdited(Exif.read(out));
      assert.strictEqual(String.fromCharCode(...out.subarray(12, 16)), "VP8X");
      // EXIF and alpha flags, then a 300×200 canvas.
      assert.deepStrictEqual([...out.subarray(20, 30)], [0x18, 0, 0, 0, 43, 1, 0, 199, 0, 0]);
      assert.strictEqual(new DataView(out.buffer).getUint32(4, true), out.length - 8);
      const stripped = written(Exif.strip(out));
      assertNone(Exif.read(stripped));
      assert.strictEqual(stripped[20], 0x10);
    });

    it("JPEG XL: replaces the box, or wraps a bare codestream", () => {
      assertEdited(Exif.read(written(Exif.write(jxl(Option.some([...sample])), edited))));
      assertNone(Exif.read(written(Exif.strip(jxl(Option.some([...sample]))))));
      const wrapped = written(Exif.write(Uint8Array.from(jxlCodestream), edited));
      assertEdited(Exif.read(wrapped));
      assert.deepStrictEqual([...wrapped.subarray(-jxlCodestream.length)], jxlCodestream);
    });

    it("HEIF: overwrites in place when the data fits", () => {
      const file = heif([...sample]);
      const stripped = written(Exif.strip(file));
      assert.strictEqual(stripped.length, file.length);
      assertNone(Exif.read(stripped));
      const roomy = heif([...sample], sample.length + 200);
      assertEdited(Exif.read(written(Exif.write(roomy, edited))));
      const tight = heif([...tiff({ ifd0: [field(Exif.Tag.Make, 2, "X")] })]);
      assert.isTrue(Result.isFailure(Exif.write(tight, edited)));
    });

    it("stripLocation keeps everything but GPS", () => {
      const out = some(Exif.read(written(Exif.stripLocation(jpeg(sample)))));
      assertNone(Exif.location(out));
      assert.deepStrictEqual(Exif.make(out), Option.some("Fujifilm"));
      const noGps = jpeg(tiff({ ifd0: [field(Exif.Tag.Make, 2, "X")] }));
      assert.strictEqual(written(Exif.stripLocation(noGps)), noGps);
    });

    it("fails for TIFF and unknown formats", () => {
      const tiffError = Result.getFailure(Exif.write(sample, edited));
      assert.deepStrictEqual(
        Option.map(tiffError, (writeError) => writeError._tag),
        Option.some("UnsupportedOperation"),
      );
      const unknown = Result.getFailure(Exif.strip(Uint8Array.from(ascii("hello"))));
      assert.isTrue(Option.isNone(unknown));
      const unknownWrite = Result.getFailure(Exif.write(Uint8Array.from(ascii("hello")), edited));
      assert.deepStrictEqual(
        Option.map(unknownWrite, (writeError) => writeError._tag),
        Option.some("UnsupportedFormat"),
      );
    });
  });

  describe("XMP", () => {
    const files: ReadonlyArray<readonly [string, Uint8Array]> = [
      ["JPEG", jpegWithXmp(sample, xmpPacket)],
      ["PNG", pngWithXmp(itxt(xmpPacket))],
      ["WebP", riff(vp8l(), ["EXIF", [...sample]], ["XMP ", xmpPacket])],
      ["JPEG XL", Uint8Array.from([...jxl(Option.some([...sample])), ...box("xml ", xmpPacket)])],
      ["HEIF", heif([...sample], sample.length + 4, xmpPacket)],
    ];

    files.forEach(([name, file]) => {
      it(`${name}: strip removes EXIF and XMP`, () => {
        assert.isTrue(Option.isSome(xmpOf(file)));
        const stripped = written(Exif.strip(file));
        assertNone(Exif.read(stripped));
        assertNone(xmpOf(stripped));
      });

      it(`${name}: stripLocation edits XMP and keeps its other properties`, () => {
        const out = written(Exif.stripLocation(file));
        assertLocationFree(xmpOf(out));
        const exif = some(Exif.read(out));
        assertNone(Exif.location(exif));
        assert.deepStrictEqual(Exif.make(exif), Option.some("Fujifilm"));
      });
    });

    it("WebP: flags XMP in the VP8X header, and clears the flag when stripped", () => {
      const file = riff(vp8l(), ["XMP ", xmpPacket]);
      const out = written(Exif.stripLocation(file));
      assert.strictEqual(flags(out) & 0x0c, 0x04);
      assert.strictEqual(flags(written(Exif.strip(out))) & 0x0c, 0);
    });

    it("removes a compressed PNG packet whole, since it cannot be edited", () => {
      const file = pngWithXmp(itxt([0x78, 0x9c, 1, 2, 3], true));
      assert.isTrue(Option.isSome(Containers.find(file).xmp));
      const out = written(Exif.stripLocation(file));
      assertNone(Containers.find(out).xmp);
    });

    it("removes a packet whole when coordinates survive the edit", () => {
      // A prefix bound to no known namespace hides the coordinates from the edit.
      const hidden = ascii(
        `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description q:GPSLatitude="1"/></rdf:RDF></x:xmpmeta>`,
      );
      const out = written(Exif.stripLocation(riff(vp8l(), ["XMP ", hidden])));
      assertNone(Containers.find(out).xmp);
    });

    it("removes a packet whole when a location namespace is the default", () => {
      const unprefixed = ascii(
        `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description>` +
          `<City xmlns="http://ns.adobe.com/photoshop/1.0/">Sydney</City>` +
          `</rdf:Description></rdf:RDF></x:xmpmeta>`,
      );
      const out = written(Exif.stripLocation(riff(vp8l(), ["XMP ", unprefixed])));
      assertNone(Containers.find(out).xmp);
    });

    it("leaves a file without location as it is", () => {
      const quiet = ascii(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF/></x:xmpmeta>`);
      const file = riff(vp8l(), ["XMP ", quiet]);
      assert.strictEqual(written(Exif.stripLocation(file)), file);
    });
  });

  describe("location outside the first EXIF and XMP", () => {
    const noGps = tiff({ ifd0: [field(Exif.Tag.Make, 2, "Fujifilm")] });

    const dataset = (record: number, number: number, value: string) => [
      0x1c,
      record,
      number,
      ...be16(value.length),
      ...ascii(value),
    ];
    const resource = (id: number, data: ReadonlyArray<number>) => [
      ...ascii("8BIM"),
      ...be16(id),
      0,
      0,
      ...be32(data.length),
      ...data,
      ...(data.length % 2 === 1 ? [0] : []),
    ];
    const iptc = [
      ...dataset(2, 120, "Harbour at dusk"),
      ...dataset(2, 90, "Sydney"),
      ...dataset(2, 101, "Australia"),
    ];
    const photoshop = segment(0xed, [
      ...ascii("Photoshop 3.0"),
      0,
      ...resource(0x0404, iptc),
      ...resource(
        0x0425,
        Array.makeBy(16, () => 7),
      ),
      ...resource(0x03ed, [1, 2, 3, 4]),
    ]);

    it("rewrites every EXIF block, not just the first", () => {
      const file = jpegOf([exifSegment(noGps), exifSegment(sample)]);
      const out = written(Exif.stripLocation(file));
      assert.strictEqual(text(out).split("Exif\0\0").length - 1, 1);
      const exif = some(Exif.read(out));
      assertNone(Exif.location(exif));
      assert.deepStrictEqual(Exif.make(exif), Option.some("Fujifilm"));
    });

    it("removes IPTC location datasets and keeps the others", () => {
      const out = written(Exif.stripLocation(jpegOf([photoshop])));
      assert.include(text(out), "Harbour at dusk");
      assert.notInclude(text(out), "Sydney");
      assert.notInclude(text(out), "Australia");
      // The digest of the old IPTC block goes; other resources stay.
      assert.notInclude(text(out), "8BIM\x04\x25");
      assert.include(text(out), "8BIM\x03\xed");
      const quiet = jpegOf([
        segment(0xed, [...ascii("Photoshop 3.0"), 0, ...resource(0x0404, dataset(2, 5, "T"))]),
      ]);
      assert.strictEqual(written(Exif.stripLocation(quiet)), quiet);
    });

    it("drops an IPTC block it cannot read, and strip drops IPTC whole", () => {
      const broken = jpegOf([segment(0xed, [...ascii("Photoshop 3.0"), 0, ...ascii("8BIM")])]);
      assert.notInclude(text(written(Exif.stripLocation(broken))), "Photoshop");
      assert.notInclude(text(written(Exif.strip(jpegOf([photoshop])))), "Photoshop");
    });

    it("removes images after the primary one, with their MPF index", () => {
      const secondary = [...jpegOf([exifSegment(sample)])];
      const mpf = segment(0xe2, [...ascii("MPF"), 0, 1, 2, 3, 4]);
      const file = jpegOf([exifSegment(noGps), mpf], secondary);
      const out = written(Exif.stripLocation(file));
      assert.deepStrictEqual([...out.subarray(-2)], [0xff, 0xd9]);
      assert.notInclude(text(out), "MPF");
      assert.strictEqual(text(out).split("Exif\0\0").length - 1, 1);
      assert.isBelow(out.length, file.length - secondary.length);
    });

    // A Multi-Picture index of a primary image and the ones after it.
    const mpfSegment = (
      images: ReadonlyArray<{ size: number; offset: number }>,
      little: boolean,
    ) => {
      const u32 = little ? le32 : be32;
      const entries = [{ size: 0, offset: 0 }, ...images].flatMap(({ size, offset }) =>
        [0, size, offset, 0].flatMap(u32),
      );
      const u16 = (total: number) => (little ? [total & 0xff, total >> 8] : be16(total));
      return segment(0xe2, [
        ...ascii("MPF"),
        0,
        ...(little ? [0x49, 0x49, 0x2a, 0] : [0x4d, 0x4d, 0, 0x2a]),
        ...u32(8),
        ...u16(1),
        ...u16(0xb002),
        ...u16(7),
        ...u32(entries.length),
        ...u32(26),
        ...u32(0),
        ...entries,
      ]);
    };
    // A JPEG followed by images its index lists, and then by `trailer`.
    const multiPicture = (
      exif: Uint8Array,
      images: ReadonlyArray<Uint8Array>,
      trailer: ReadonlyArray<number> = [],
      little = false,
    ) => {
      const build = (offsets: ReadonlyArray<number>) =>
        jpegOf(
          [
            exifSegment(exif),
            mpfSegment(
              images.map((image, index) => ({ size: image.length, offset: offsets[index] ?? 0 })),
              little,
            ),
          ],
          [...images.flatMap((image) => [...image]), ...trailer],
        );
      const layout = build([]);
      const tiffAt = text(layout).indexOf("MPF") + 4;
      const from =
        layout.length - trailer.length - images.reduce((total, image) => total + image.length, 0);
      return build(
        images.map(
          (_, index) =>
            from -
            tiffAt +
            images.slice(0, index).reduce((total, image) => total + image.length, 0),
        ),
      );
    };
    const gainMap = jpegOf([exifSegment(sample), segment(0xe1, ascii("hdrgm:Version"))]);

    it.each([false, true])(
      "keeps a gain map, without its location (little-endian: %s)",
      (little) => {
        const file = multiPicture(sample, [gainMap, gainMap], ascii("SEFT trailer"), little);
        const out = written(Exif.stripLocation(file));
        const images = listed(out, little);
        assert.strictEqual(images.length, 3);
        images.forEach((image) => {
          assert.deepStrictEqual([...image.subarray(0, 2)], [0xff, 0xd8]);
          const exif = some(Exif.read(image));
          assertNone(Exif.location(exif));
          assert.isTrue(Option.isSome(Exif.make(exif)));
        });
        // XMP records a gain map's length too, so it must not change.
        assert.strictEqual(images[1]?.length, gainMap.length);
        assert.include(text(images[2] ?? new Uint8Array()), "hdrgm:Version");
        assert.notInclude(text(out), "SEFT");
        assert.strictEqual(
          images.reduce((total, image) => total + image.length, 0),
          out.length,
        );
        assert.strictEqual(written(Exif.stripLocation(out)), out, "a second pass changes nothing");
      },
    );

    it("returns a file with a gain map and no location as it is", () => {
      const file = multiPicture(noGps, [jpegOf([exifSegment(noGps)])]);
      assert.strictEqual(written(Exif.stripLocation(file)), file);
    });

    it("removes the later images when one is not where the index says, or is no JPEG", () => {
      const notJpeg = Uint8Array.from([...ascii("MOVE"), ...sample]);
      const nested = multiPicture(noGps, [gainMap]);
      [
        multiPicture(noGps, [notJpeg]),
        multiPicture(noGps, [gainMap, notJpeg]),
        // Cut short, so the index points past the end.
        multiPicture(noGps, [gainMap]).subarray(0, -4),
      ].forEach((file) => {
        const out = written(Exif.stripLocation(file));
        assert.notInclude(text(out), "MPF");
        assert.strictEqual(text(out).split("Exif\0\0").length - 1, 1);
      });
      // An image inside a later image goes, and its host stays.
      const out = written(Exif.stripLocation(multiPicture(noGps, [nested])));
      assert.strictEqual(listed(out).length, 2);
      assert.strictEqual(text(out).split("Exif\0\0").length - 1, 2);
    });

    it("strip removes a gain map", () => {
      const out = written(Exif.strip(multiPicture(sample, [gainMap])));
      assert.notInclude(text(out), "MPF");
      assert.notInclude(text(out), "hdrgm");
    });
  });
});
