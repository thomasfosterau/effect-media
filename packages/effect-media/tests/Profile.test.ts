import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Encoded from "../src/Encoded.ts";
import * as ImageBackend from "../src/ImageBackend.ts";
import * as MediaType from "../src/MediaType.ts";
import * as Raster from "../src/Raster.ts";

const ascii = (text: string): Array<number> =>
  Array.from(text, (character) => character.charCodeAt(0));
const be16 = (count: number) => [(count >> 8) & 0xff, count & 0xff];
const be32 = (count: number) => [...be16(count >>> 16), ...be16(count & 0xffff)];
const fixed = (count: number) => be32(Math.round(count * 0x1_0000) >>> 0);

const xyz = (xValue: number, yValue: number, zValue: number) => [
  ...ascii("XYZ "),
  ...be32(0),
  ...fixed(xValue),
  ...fixed(yValue),
  ...fixed(zValue),
];
const curv = (...values: ReadonlyArray<number>) => [
  ...ascii("curv"),
  ...be32(0),
  ...be32(values.length),
  ...values.flatMap(be16),
];
const para = (kind: number, ...values: ReadonlyArray<number>) => [
  ...ascii("para"),
  ...be32(0),
  ...be16(kind),
  0,
  0,
  ...values.flatMap(fixed),
];

const profile = (
  space: string,
  tags: ReadonlyArray<readonly [name: string, data: ReadonlyArray<number>]>,
): ReadonlyArray<number> => {
  const header = Array.from({ length: 128 }, () => 0);
  header.splice(16, 8, ...ascii(space), ...ascii("XYZ "));
  header.splice(36, 4, ...ascii("acsp"));
  const from = 128 + 4 + tags.length * 12;
  const table = tags.flatMap(([name, data], index) =>
    ascii(name).concat(
      be32(from + tags.slice(0, index).reduce((total, [, earlier]) => total + earlier.length, 0)),
      be32(data.length),
    ),
  );
  return [...header, ...be32(tags.length), ...table, ...tags.flatMap(([, data]) => data)];
};

const adobe = (curve: ReadonlyArray<number>) =>
  profile("RGB ", [
    ["rXYZ", xyz(0.60974, 0.31111, 0.01947)],
    ["gXYZ", xyz(0.20528, 0.62567, 0.06087)],
    ["bXYZ", xyz(0.14919, 0.06322, 0.74457)],
    ["rTRC", curve],
    ["gTRC", curve],
    ["bTRC", curve],
  ]);

const jpegWith = (icc: ReadonlyArray<number>, parts = 1): Uint8Array => {
  const size = Math.ceil(icc.length / parts);
  const segments = Array.from({ length: parts }, (_, index) => {
    const data = icc.slice(index * size, (index + 1) * size);
    const payload = [...ascii("ICC_PROFILE"), 0, index + 1, parts, ...data];
    return [0xff, 0xe2, ...be16(payload.length + 2), ...payload];
  });
  // Segments may come in any order; their numbers say how they join.
  return Uint8Array.from([
    0xff,
    0xd8,
    ...segments.toReversed().flat(),
    0xff,
    0xda,
    0,
    2,
    0xff,
    0xd9,
  ]);
};

const pngWith = (type: string, data: ReadonlyArray<number>): Uint8Array =>
  Uint8Array.from([
    0x89,
    ...ascii("PNG\r\n\x1a\n"),
    ...be32(data.length),
    ...ascii(type),
    ...data,
    ...be32(0),
    ...be32(0),
    ...ascii("IEND"),
    ...be32(0),
  ]);

const convert = (
  bytes: Uint8Array,
  format: "jpeg" | "png",
  pixel: readonly [number, number, number],
) =>
  Effect.gen(function* () {
    const raster = yield* Effect.fromResult(Raster.make(1, 1, Uint8Array.from([...pixel, 77])));
    const image = new Encoded.EncodedImage({
      bytes,
      mediaType: MediaType.imageFormatMediaType[format],
    });

    return Array.from((yield* ImageBackend.toSrgb("test", image, raster)).data);
  });

const assertPixel = (actual: ReadonlyArray<number>, expected: ReadonlyArray<number>) => {
  assert.isTrue(
    actual.every((value, index) => Math.abs(value - (expected[index] ?? 0)) <= 1),
    `${actual.join(",")} is not ${expected.join(",")}`,
  );
};

describe("toSrgb", () => {
  // Adobe RGB (100, 150, 100) in sRGB, as Little CMS converts it.
  const stored = [100, 150, 100] as const;
  const expected = [66, 151, 97, 77];

  it.effect("converts by a gamma, a table or a formula, and keeps alpha", () =>
    Effect.gen(function* () {
      const gamma = 563 / 256;
      const table = Array.from({ length: 1024 }, (_, index) =>
        Math.round(0xffff * (index / 1023) ** gamma),
      );
      const curves = [
        curv(563),
        curv(...table),
        para(0, gamma),
        para(1, gamma, 1, 0),
        para(2, gamma, 1, 0, 0),
        para(3, gamma, 1, 0, 1, 0),
        para(4, gamma, 1, 0, 1, 0, 0, 0),
      ];
      yield* Effect.forEach(
        curves,
        (curve) =>
          Effect.map(convert(jpegWith(adobe(curve)), "jpeg", stored), (pixel) => {
            assertPixel(pixel, expected);
          }),
        { concurrency: 1 },
      );
    }),
  );

  it.effect("joins a profile split across segments", () =>
    Effect.gen(function* () {
      assertPixel(yield* convert(jpegWith(adobe(curv(563)), 3), "jpeg", stored), expected);
    }),
  );

  it.effect("applies a grey profile's curve", () =>
    Effect.gen(function* () {
      const linear = jpegWith(profile("GRAY", [["kTRC", curv()]]));
      assertPixel(yield* convert(linear, "jpeg", [55, 55, 55]), [128, 128, 128, 77]);
    }),
  );

  it.effect("reads a PNG's colour codes", () =>
    Effect.gen(function* () {
      // Display P3 with sRGB's transfer function, then plain sRGB, then PQ, which is left alone.
      assertPixel(
        yield* convert(pngWith("cICP", [12, 13, 0, 1]), "png", [215, 69, 49]),
        [233, 51, 35, 77],
      );
      assertPixel(yield* convert(pngWith("cICP", [1, 13, 0, 1]), "png", stored), [...stored, 77]);
      assertPixel(yield* convert(pngWith("cICP", [9, 16, 0, 1]), "png", stored), [...stored, 77]);
    }),
  );

  it.effect("ignores a profile that is not one, and fails on one it cannot apply", () =>
    Effect.gen(function* () {
      const junk = Array.from({ length: 200 }, (_, index) => index);
      assertPixel(yield* convert(jpegWith(junk), "jpeg", stored), [...stored, 77]);
      // A name, then a "zlib" stream that is not one.
      assertPixel(
        yield* convert(pngWith("iCCP", [0x70, 0, 0, 0x78, 0x9c, 0xff, 0xff]), "png", stored),
        [...stored, 77],
      );
      const error = yield* Effect.flip(
        convert(jpegWith(profile("CMYK", [["A2B0", ascii("mft2")]])), "jpeg", stored),
      );
      assert.strictEqual(error._tag, "DecodeError");
      assert.include(error.message, "CMYK");
    }),
  );
});
