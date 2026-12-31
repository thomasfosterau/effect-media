import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Encoded from "../src/Encoded.ts";
import * as MediaType from "../src/MediaType.ts";

// Files laid out as each camera writes them, with the sensor data left out.

const ascii = (text: string): Array<number> =>
  Array.from(text, (character) => character.charCodeAt(0));
const le16 = (count: number) => [count & 0xff, count >> 8];
const le32 = (count: number) => [...le16(count & 0xffff), ...le16(count >>> 16)];
const be32 = (count: number) => le32(count).toReversed();
const be16 = (count: number) => le16(count).toReversed();

// A JPEG of one frame header and an empty scan. `marker` 0xC3 is lossless: sensor data.
const jpeg = (width: number, height: number, marker = 0xc0): ReadonlyArray<number> => [
  255,
  216,
  255,
  marker,
  0,
  11,
  8,
  ...be16(height),
  ...be16(width),
  1,
  1,
  17,
  0,
  255,
  218,
  0,
  2,
  18,
  255,
  217,
];

type Tag = readonly [tag: number, value: number | string | ReadonlyArray<number>];

/** A little-endian TIFF whose directories are placed at fixed offsets. */
const tiff = (
  directories: ReadonlyArray<{
    readonly at: number;
    readonly tags: ReadonlyArray<Tag>;
    readonly next?: number;
  }>,
  blobs: ReadonlyArray<{ readonly at: number; readonly bytes: ReadonlyArray<number> }> = [],
): Uint8Array => {
  const out = new Uint8Array(4096);
  out.set([0x49, 0x49, 0x2a, 0, ...le32(directories[0]?.at ?? 0)]);
  directories.forEach(({ at, tags, next = 0 }) => {
    out.set(le16(tags.length), at);
    let dataAt = at + 2 + tags.length * 12 + 4;
    tags.forEach(([tag, value], index) => {
      const [type, count, data] = Predicate.isString(value)
        ? [2, value.length + 1, [...ascii(value), 0]]
        : Predicate.isNumber(value)
          ? [4, 1, le32(value)]
          : [4, value.length, value.flatMap(le32)];
      const inline = data.length <= 4;
      out.set(
        [...le16(tag), ...le16(type), ...le32(count), ...(inline ? data : le32(dataAt))],
        at + 2 + index * 12,
      );
      if (!inline) {
        out.set(data, dataAt);
        dataAt += data.length;
      }
    });
    out.set(le32(next), at + 2 + tags.length * 12);
  });
  blobs.forEach(({ at, bytes }) => {
    out.set(bytes, at);
  });
  return out;
};

const small = jpeg(160, 120);
const full = jpeg(6000, 4000);
const sensor = jpeg(6048, 4024, 0xc3);

const cr2 = () => {
  const file = tiff(
    [
      // The first directory holds the full-size JPEG as a strip.
      {
        at: 16,
        tags: [
          [0x0103, 6],
          [0x010f, "Canon"],
          [0x0111, 1024],
          [0x0112, 6],
          [0x0117, full.length],
        ],
        next: 256,
      },
      {
        at: 256,
        tags: [
          [0x0201, 2048],
          [0x0202, small.length],
        ],
        next: 512,
      },
      {
        at: 512,
        tags: [
          [0x0103, 6],
          [0x0111, 3072],
          [0x0117, sensor.length],
        ],
      },
    ],
    [
      { at: 1024, bytes: full },
      { at: 2048, bytes: small },
      { at: 3072, bytes: sensor },
    ],
  );
  file.set([0x43, 0x52, 2, 0], 8);
  return file;
};

// A reduced image first, then a full-size preview and the sensor data in subdirectories.
const makerRaw = (make: string, extra: ReadonlyArray<Tag> = []) =>
  tiff(
    [
      {
        at: 8,
        tags: [
          [0x00fe, 1],
          [0x010f, make],
          [0x0112, 8],
          [0x014a, [256, 512]],
          [0x0201, 2048],
          [0x0202, small.length],
          ...extra,
        ],
      },
      {
        at: 256,
        tags: [
          [0x0201, 1024],
          [0x0202, full.length],
        ],
      },
      {
        at: 512,
        tags: [
          [0x0103, 7],
          [0x0111, 3072],
          [0x0117, sensor.length],
        ],
      },
    ],
    [
      { at: 1024, bytes: full },
      { at: 2048, bytes: small },
      { at: 3072, bytes: sensor },
    ],
  );

const box = (type: string, ...payload: ReadonlyArray<ReadonlyArray<number>>): Array<number> => {
  const body = payload.flat();
  return [...be32(8 + body.length), ...ascii(type), ...body];
};

const cr3 = (withTrack: boolean) => {
  const uuid = Array.from({ length: 16 }, (_, index) => index);
  const cmt1 = [...tiff([{ at: 8, tags: [[0x0112, 6]] }]).subarray(0, 64)];
  const track = (at: number) =>
    box(
      "trak",
      box(
        "mdia",
        box(
          "minf",
          box(
            "stbl",
            box("stsz", be32(0), be32(0), be32(1), be32(full.length)),
            box("co64", be32(0), be32(1), be32(0), be32(at)),
          ),
        ),
      ),
    );
  const build = (at: number) => [
    ...box("ftyp", ascii("crx "), be32(1), ascii("crx isom")),
    ...box("moov", box("uuid", uuid, box("CMT1", cmt1)), ...(withTrack ? [track(at)] : [])),
    ...box(
      "uuid",
      uuid,
      be32(0),
      be32(1),
      box("PRVW", be32(0), [0, 1, 0, 160, 0, 120, 0, 1], be32(small.length), small),
    ),
  ];
  return Uint8Array.from([...build(build(0).length + 8), ...box("mdat", full)]);
};

const encoded = (bytes: Uint8Array) =>
  Option.match(MediaType.sniff(bytes), {
    onNone: () => assert.fail("not identified"),
    onSome: (mediaType) => new Encoded.EncodedImage({ bytes, mediaType }),
  });

const previewSize = (bytes: Uint8Array) =>
  Option.map(
    Option.flatMap(Encoded.embeddedPreview(encoded(bytes)), Encoded.dimensions),
    ({ width, height }) => `${width}x${height}`,
  );

describe("camera RAW files", () => {
  it("are told apart from plain TIFF", () => {
    assert.strictEqual(encoded(cr2()).mediaType, "image/x-canon-cr2");
    assert.strictEqual(encoded(cr3(true)).mediaType, "image/x-canon-cr3");
    assert.strictEqual(encoded(makerRaw("NIKON CORPORATION")).mediaType, "image/x-nikon-nef");
    assert.strictEqual(encoded(makerRaw("SONY")).mediaType, "image/x-sony-arw");
    // A DNG converted from a NEF keeps Nikon's name.
    assert.strictEqual(
      encoded(makerRaw("NIKON CORPORATION", [[0xc612, 0x0401]])).mediaType,
      "image/x-adobe-dng",
    );
  });

  it("are not confused with a TIFF the maker's software exported", () => {
    const exported = tiff([
      {
        at: 8,
        tags: [
          [0x00fe, 0],
          [0x0103, 1],
          [0x010f, "NIKON CORPORATION"],
        ],
      },
    ]);
    assert.strictEqual(encoded(exported).mediaType, "image/tiff");
    assert.isTrue(Option.isNone(Encoded.embeddedPreview(encoded(exported))));
  });

  it("give their largest viewable JPEG, not the lossless one that holds sensor data", () => {
    const files = [cr2(), cr3(true), makerRaw("NIKON"), makerRaw("SONY")];
    files.forEach((file) => {
      assert.deepStrictEqual(previewSize(file), Option.some("6000x4000"));
    });
    assert.deepStrictEqual(previewSize(cr3(false)), Option.some("160x120"));
  });

  it("give the orientation to turn the preview upright", () => {
    assert.strictEqual(Encoded.orientation(encoded(cr2())), 6);
    assert.strictEqual(Encoded.orientation(encoded(cr3(true))), 6);
    assert.strictEqual(Encoded.orientation(encoded(makerRaw("SONY"))), 8);
  });

  it("give no preview when directories loop or point outside the file", () => {
    const looping = tiff([
      {
        at: 8,
        tags: [
          [0x014a, [8, 8]],
          [0x0201, 1_000_000],
          [0x0202, 5000],
          [0xc612, 1],
        ],
        next: 8,
      },
    ]);
    assert.isTrue(Option.isNone(previewSize(looping)));
  });
});
