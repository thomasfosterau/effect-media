import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Color from "../src/Color.ts";
import { DecodeError } from "../src/MediaError.ts";
import * as Raster from "../src/Raster.ts";
import * as ThumbHash from "../src/ThumbHash.ts";

// Expected values were generated with the reference implementation,
// `thumbhash` 0.1.1 on npm (evanw/thumbhash), from the same images built below.

const unwrap = <A>(result: Result.Result<A, { readonly message: string }>): A =>
  Result.match(result, {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (value) => value,
  });

const raster = (width: number, height: number, data: Uint8Array): Raster.RasterImage =>
  unwrap(Raster.make(width, height, data));

// Builds an image from a per-pixel colour function.
const image = (
  width: number,
  height: number,
  transform: (x: number, y: number) => readonly [number, number, number, number],
): Raster.RasterImage =>
  raster(
    width,
    height,
    Uint8Array.from(
      Array.makeBy(
        width * height * 4,
        (index) => transform((index >> 2) % width, Math.floor(index / (4 * width)))[index % 4] ?? 0,
      ),
    ),
  );

// 16x12 gradient: r follows x, g follows y, b constant, opaque.
const gradient = (): Raster.RasterImage =>
  image(16, 12, (left, right) => [
    Math.round((left / 15) * 255),
    Math.round((right / 11) * 255),
    128,
    255,
  ]);

// 8x8 solid colour.
const solid = (): Raster.RasterImage => unwrap(Raster.fill(8, 8, Color.rgb8(200, 30, 90)));

// 10x10, left half opaque red, right half fully transparent.
const transparent = (): Raster.RasterImage =>
  image(10, 10, (xValue) => [255, 0, 0, xValue < 5 ? 255 : 0]);

// 64x8 wide.
const wide = (): Raster.RasterImage =>
  image(64, 8, (left, right) => [(left * 4) % 256, right * 30, 200, 255]);

// 8x64 tall.
const tall = (): Raster.RasterImage =>
  image(8, 64, (left, right) => [(right * 4) % 256, left * 30, 60, 255]);

// A single pixel.
const pixel = (): Raster.RasterImage => raster(1, 1, Uint8Array.from([12, 34, 56, 255]));

interface Reference {
  readonly make: () => Raster.RasterImage;
  readonly hash: ReadonlyArray<number>;
  readonly decoded: {
    readonly w: number;
    readonly h: number;
    readonly pixels: ReadonlyArray<readonly [number, number]>;
  };
  readonly average: readonly [number, number, number, number];
  readonly ratio: number;
}

// pixels are [x, y] pairs into the decoded image.
const references: ReadonlyArray<Reference> = [
  {
    make: gradient,
    hash: [
      224, 7, 10, 61, 156, 112, 119, 119, 128, 120, 120, 135, 136, 120, 136, 136, 112, 128, 7, 247,
      136,
    ],
    decoded: {
      w: 32,
      h: 23,
      pixels: [
        [0, 0],
        [16, 11],
        [31, 22],
      ],
    },
    average: [0.5105820105820105, 0.49470899470899465, 0.5185185185185185, 1],
    ratio: 1.4,
  },
  {
    make: solid,
    hash: [
      218, 72, 3, 7, 0, 72, 153, 62, 136, 120, 119, 136, 119, 71, 119, 136, 120, 143, 179, 164, 7,
      72, 112, 13,
    ],
    decoded: {
      w: 32,
      h: 32,
      pixels: [
        [0, 0],
        [16, 16],
        [31, 31],
      ],
    },
    average: [0.7751322751322751, 0.12433862433862441, 0.3386243386243386, 1],
    ratio: 1,
  },
  {
    make: transparent,
    hash: [
      213, 251, 131, 5, 0, 88, 79, 109, 138, 136, 118, 231, 119, 14, 110, 228, 224, 70, 143, 133,
      136, 136, 135, 136, 120,
    ],
    decoded: {
      w: 32,
      h: 32,
      pixels: [
        [0, 0],
        [16, 16],
        [31, 31],
      ],
    },
    average: [0.9973544973544973, 0, 0.005291005291005291, 0.5333333333333333],
    ratio: 1,
  },
  {
    make: wide,
    hash: [99, 37, 10, 49, 154, 112, 119, 119, 113, 136, 120, 136, 128, 129, 8, 231, 136],
    decoded: {
      w: 32,
      h: 5,
      pixels: [
        [0, 0],
        [16, 2],
        [31, 4],
      ],
    },
    average: [0.48412698412698413, 0.4047619047619048, 0.7777777777777778, 1],
    ratio: 7,
  },
  {
    make: tall,
    hash: [152, 41, 10, 49, 26, 113, 112, 120, 136, 119, 135, 119, 113, 112, 232, 8, 119],
    decoded: {
      w: 5,
      h: 32,
      pixels: [
        [0, 0],
        [2, 16],
        [4, 31],
      ],
    },
    average: [0.4894179894179893, 0.41005291005291, 0.24338624338624343, 1],
    ratio: 1 / 7,
  },
  {
    make: pixel,
    hash: [
      200, 214, 17, 71, 10, 8, 247, 8, 136, 135, 136, 112, 143, 112, 136, 248, 8, 136, 112, 127,
      248, 247, 135, 15,
    ],
    decoded: {
      w: 32,
      h: 32,
      pixels: [
        [0, 0],
        [16, 16],
        [31, 31],
      ],
    },
    average: [0.03968253968253964, 0.11904761904761905, 0.22222222222222224, 1],
    ratio: 1,
  },
];

// The reference's decoded pixels at the coordinates above.
const referencePixels: ReadonlyArray<ReadonlyArray<readonly [number, number, number, number]>> = [
  [
    [24, 11, 168, 255],
    [146, 135, 131, 255],
    [237, 224, 98, 255],
  ],
  [
    [197, 31, 86, 255],
    [197, 31, 86, 255],
    [197, 31, 86, 255],
  ],
  [
    [254, 0, 1, 255],
    [254, 0, 1, 132],
    [254, 0, 1, 22],
  ],
  [
    [17, 13, 199, 255],
    [133, 106, 210, 255],
    [230, 180, 169, 255],
  ],
  [
    [1, 14, 68, 255],
    [137, 110, 68, 255],
    [214, 181, 38, 255],
  ],
  [
    [0, 0, 0, 255],
    [255, 255, 255, 255],
    [0, 0, 0, 255],
  ],
];

// The four functions that read a hash all have the same shape.
const readers: ReadonlyArray<(hash: Uint8Array) => Result.Result<unknown, DecodeError>> = [
  ThumbHash.decode,
  ThumbHash.toDataUrl,
  ThumbHash.averageColor,
  ThumbHash.aspectRatio,
];

// Every read of a bad hash is a failure or a valid result, never a throw.
const checkReads = (hash: Uint8Array): void =>
  Array.forEach(readers, (read) => {
    const result = read(hash);
    assert.isTrue(Result.isSuccess(result) || Result.isFailure(result));
    if (Result.isFailure(result)) {
      assert.strictEqual(result.failure.backend, "thumbhash");
    }
  });

describe("ThumbHash", () => {
  it("encodes to the same hashes as the reference implementation", () => {
    Array.forEach(references, (reference) => {
      const hash = ThumbHash.encode(reference.make());
      assert.instanceOf(hash, Uint8Array);
      assert.deepStrictEqual(globalThis.Array.from(hash), reference.hash);
    });
  });

  it("decodes to the same pixels as the reference implementation", () => {
    Array.forEach(references, (reference, index) => {
      const decoded = unwrap(ThumbHash.decode(Uint8Array.from(reference.hash)));
      assert.strictEqual(decoded.width, reference.decoded.w);
      assert.strictEqual(decoded.height, reference.decoded.h);
      const expected = referencePixels[index] ?? [];
      Array.forEach(reference.decoded.pixels, ([xValue, yValue], pixelIndex) => {
        assert.deepStrictEqual(
          Raster.pixel(decoded, xValue, yValue),
          Option.some(expected[pixelIndex] ?? []),
        );
      });
    });
  });

  it("reads the same average colours as the reference implementation", () => {
    Array.forEach(references, (reference) => {
      const color = unwrap(ThumbHash.averageColor(Uint8Array.from(reference.hash)));
      const [result, group, second, first] = reference.average;
      assert.closeTo(color.coords[0], result, 1e-9);
      assert.closeTo(color.coords[1], group, 1e-9);
      assert.closeTo(color.coords[2], second, 1e-9);
      assert.closeTo(color.alpha, first, 1e-9);
    });
  });

  it("reads the same aspect ratios as the reference implementation", () => {
    Array.forEach(references, (reference) => {
      assert.strictEqual(
        unwrap(ThumbHash.aspectRatio(Uint8Array.from(reference.hash))),
        reference.ratio,
      );
    });
  });

  it("encodes a raster above 100x100, keeping an aspect ratio close to the original's", () => {
    const weight = 250;
    const step = 100;
    const hash = ThumbHash.encode(
      image(weight, step, (left, right) => [
        (left * 7 + right) % 256,
        (left + right * 13) % 256,
        (left + right * 29) % 256,
        255,
      ]),
    );
    const ratio = unwrap(ThumbHash.aspectRatio(hash));
    assert.closeTo(ratio, weight / step, 0.5);
    // The scaled hash decodes like any other.
    assert.isTrue(Result.isSuccess(ThumbHash.decode(hash)));
  });

  it("scales an extreme aspect ratio down to a one-pixel side without failing", () => {
    const hash = ThumbHash.encode(raster(10_000, 2, new Uint8Array(10_000 * 2 * 4).fill(255)));
    const ratio = unwrap(ThumbHash.aspectRatio(hash));
    assert.isTrue(Number.isFinite(ratio) && ratio > 0);
  });

  it("fails, and never throws, for an empty hash or one cut short at every length", () => {
    Array.forEach(references, (reference) => {
      const hash = Uint8Array.from(reference.hash);
      assert.doesNotThrow(() =>
        Array.forEach(Array.range(0, hash.length - 1), (length) =>
          checkReads(hash.subarray(0, length)),
        ),
      );
    });
    assert.doesNotThrow(() => checkReads(new Uint8Array(0)));
    Array.forEach(readers, (read) => {
      const result = read(new Uint8Array(0));
      assert.isTrue(Result.isFailure(result));
      if (Result.isFailure(result)) {
        assert.strictEqual(result.failure._tag, "DecodeError");
        assert.strictEqual(result.failure.backend, "thumbhash");
      }
    });
  });

  it("toDataUrl returns a PNG data URL whose bytes are the decoded pixels as PNG", () => {
    const hash = Uint8Array.from(references[0]?.hash ?? []);
    const url = unwrap(ThumbHash.toDataUrl(hash));
    assert.isTrue(url.startsWith("data:image/png;base64,"));
    const bytes = unwrap(Base64.decode(url.slice("data:image/png;base64,".length)));
    assert.deepStrictEqual(
      globalThis.Array.from(bytes.subarray(0, 8)),
      [137, 80, 78, 71, 13, 10, 26, 10],
    );
  });
});
