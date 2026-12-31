/**
 * The conformance suite: every image backend runs it against the same
 * fixtures, so that swapping backends changes speed and file size, not results.
 */
import { assert, describe, layer } from "@effect/vitest";
import * as Encoded from "@thomasfosterau/effect-media/Encoded";
import * as Image from "@thomasfosterau/effect-media/Image";
import * as Limits from "@thomasfosterau/effect-media/Limits";
import type {
  ChromaSubsampling,
  EncodeOptions,
  EncoderSetting,
  ImageBackend,
  ThumbnailSize,
} from "@thomasfosterau/effect-media/ImageBackend";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as MediaType from "@thomasfosterau/effect-media/MediaType";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import * as Transform from "@thomasfosterau/effect-media/Transform";
import * as Color from "@thomasfosterau/effect-media/Color";
import * as Geometry from "@thomasfosterau/effect-media/Geometry";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { readFileSync } from "node:fs";

/** A committed fixture's bytes. */
export const fixture = (file: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`../fixtures/${file}`, import.meta.url)));

/** The mean absolute difference per channel byte between two rasters of the same size. */
export const meanError = (left: Raster.RasterImage, right: Raster.RasterImage): number => {
  assert.strictEqual(left.width, right.width, "widths differ");
  assert.strictEqual(left.height, right.height, "heights differ");
  return (
    Array.reduce(
      Array.makeBy(left.data.length, (index) => index),
      0,
      (sum, index) => sum + Math.abs((left.data[index] ?? 0) - (right.data[index] ?? 0)),
    ) / left.data.length
  );
};

const pixelAt = (
  image: Raster.RasterImage,
  xValue: number,
  yValue: number,
): ReadonlyArray<number> =>
  Option.match(Raster.pixel(image, xValue, yValue), {
    onNone: () => assert.fail(`no pixel at ${xValue}, ${yValue}`),
    onSome: (rgba) => rgba,
  });

const assertNear = (
  actual: ReadonlyArray<number>,
  expected: ReadonlyArray<number>,
  tolerance: number,
  what: string,
) =>
  assert.isTrue(
    Array.every(
      Array.zip(actual, expected),
      ([amount, end]) => Math.abs(amount - end) <= tolerance,
    ),
    `${what}: ${actual.join(",")} is not within ${tolerance} of ${expected.join(",")}`,
  );

const text = (size: Pick<Raster.RasterImage, "width" | "height">): string =>
  `${size.width}x${size.height}`;

const unwrap = <A, E>(result: Result.Result<A, E>): A =>
  Result.match(result, {
    onFailure: (entry) => assert.fail(String(entry)),
    onSuccess: (value) => value,
  });

// A small raster with a different value in every byte, to catch any misplaced pixel.
const pattern = unwrap(
  Raster.make(5, 3, Uint8Array.from(Array.makeBy(5 * 3 * 4, (index) => (index * 37 + 11) % 256))),
);

const sameBytes = (actual: Raster.RasterImage, expected: Raster.RasterImage, what: string) => {
  assert.strictEqual(
    `${actual.width}x${actual.height}`,
    `${expected.width}x${expected.height}`,
    what,
  );
  assert.deepStrictEqual(
    globalThis.Array.from(actual.data),
    globalThis.Array.from(expected.data),
    what,
  );
};

// Runs a check per item, one at a time.
const each = <A, E, R>(items: Iterable<A>, check: (item: A) => Effect.Effect<void, E, R>) =>
  Effect.forEach(items, check, { concurrency: 1, discard: true });

const red = [255, 0, 0, 255];
const green = [0, 255, 0, 255];
const blue = [0, 0, 255, 255];
const white = [255, 255, 255, 255];

/** Checks the colours of a `display-p3` fixture, which are the same in all of them. */
export const assertPatches = (image: Raster.RasterImage, what: string): void => {
  assertNear(pixelAt(image, 16, 8), [220, 40, 30, 255], 4, `${what} red`);
  assertNear(pixelAt(image, 48, 8), [30, 190, 60, 255], 4, `${what} green`);
  assertNear(pixelAt(image, 16, 24), [40, 60, 210, 255], 4, `${what} blue`);
  assertNear(pixelAt(image, 48, 24), [230, 200, 40, 255], 4, `${what} yellow`);
};

// A copy of a file with a big-endian 16- or 32-bit field overwritten.
const patched = (bytes: Uint8Array, at: number, values: ReadonlyArray<number>): Uint8Array => {
  const copy = bytes.slice();
  copy.set(values, at);
  return copy;
};

// Where a JPEG's baseline or progressive start-of-frame marker begins.
const startOfFrame = (bytes: Uint8Array): number =>
  bytes.findIndex(
    (byte, index) => byte === 0xff && (bytes[index + 1] === 0xc0 || bytes[index + 1] === 0xc2),
  );

// How a JPEG's frame header or an AVIF's configuration says it stores colour.
const chromaOf = (image: Encoded.EncodedImage): ChromaSubsampling => {
  const { bytes, mediaType } = image;
  if (mediaType === MediaType.imageFormatMediaType.jpeg) {
    // The first component's sampling factors: twice the others', or the same.
    return bytes[startOfFrame(bytes) + 11] === 0x22 ? "4:2:0" : "4:4:4";
  }
  const av1C = new TextDecoder("latin1").decode(bytes).indexOf("av1C");
  assert.isAbove(av1C, 0, "no av1C box");
  return ((bytes[av1C + 6] ?? 0) & 0x0c) === 0x0c ? "4:2:0" : "4:4:4";
};

const thumbnailSize = (bytes: Uint8Array, box: ThumbnailSize) =>
  Image.thumbnail(bytes, box, { format: "png" }).pipe(
    Effect.flatMap((image) => Image.decode(image.bytes)),
    Effect.map(({ raster }) => text(raster)),
  );

/** Which formats an encoder setting applies to at all; every other pair is refused. */
const settingFormats = {
  progressive: ["jpeg"],
  effort: ["webp", "avif"],
  chromaSubsampling: ["jpeg", "avif"],
} as const satisfies Record<EncoderSetting, ReadonlyArray<EncodeOptions["format"]>>;

const settingExamples = [
  { setting: "progressive", options: { progressive: true } },
  { setting: "effort", options: { effort: 3 } },
  { setting: "chromaSubsampling", options: { chromaSubsampling: "4:4:4" } },
] as const;

/**
 * Registers the suite for a backend. `encoderSettings` says whether its
 * encoders take `progressive`, `effort` and `chromaSubsampling`.
 */
export const suite = (
  name: string,
  backend: Layer.Layer<ImageBackend, MediaError.BackendUnavailable>,
  encoderSettings: "honoured" | "refused" = "honoured",
): void => {
  describe(`${name} conformance`, () => {
    layer(backend, { timeout: "60 seconds" })((it) => {
      describe("decode", () => {
        it.effect("decodes JPEG, PNG, WebP and AVIF to RGBA at their stored size", () =>
          Effect.gen(function* () {
            const photo = yield* Image.decode(fixture("photo.jpg"));
            assert.strictEqual(`${photo.raster.width}x${photo.raster.height}`, "1200x800");
            yield* each(["small.png", "small.webp", "small.avif"], (file) =>
              Effect.gen(function* () {
                const { raster } = yield* Image.decode(fixture(file));
                assert.strictEqual(`${raster.width}x${raster.height}`, "120x80", file);
                assert.strictEqual(raster.data.length, 120 * 80 * 4, file);
                // The background is 75% opaque.
                assertNear([pixelAt(raster, 60, 2)[3] ?? 0], [191], 3, `${file} alpha`);
              }),
            );
          }),
        );

        it.effect("agrees with lossless sources exactly", () =>
          Effect.gen(function* () {
            const png = yield* Image.decode(fixture("small.png"));
            const webp = yield* Image.decode(fixture("small.webp"));
            sameBytes(webp.raster, png.raster, "lossless WebP vs PNG");
          }),
        );

        it.effect("returns stored pixels and the EXIF orientation, which AutoOrient applies", () =>
          each([1, 2, 3, 4, 5, 6, 7, 8], (orientation) =>
            Effect.gen(function* () {
              const what = `orientation ${orientation}`;
              const decoded = yield* Image.decode(fixture(`orientation-${orientation}.jpg`));
              assert.strictEqual(decoded.orientation, orientation, what);
              const upright = yield* Image.transform(
                decoded.raster,
                [Transform.autoOrient()],
                decoded.orientation,
              );
              assert.strictEqual(`${upright.width}x${upright.height}`, "64x32", what);
              assertNear(pixelAt(upright, 8, 8), red, 24, `${what} top left`);
              assertNear(pixelAt(upright, 56, 8), green, 24, `${what} top right`);
              assertNear(pixelAt(upright, 8, 24), blue, 24, `${what} bottom left`);
              assertNear(pixelAt(upright, 56, 24), white, 24, `${what} bottom right`);
            }),
          ),
        );

        it.effect("returns AVIF pixels upright, with the container's rotation applied", () =>
          each([1, 2, 3, 4, 5, 6, 7, 8], (orientation) =>
            Effect.gen(function* () {
              const what = `orientation ${orientation}`;
              const decoded = yield* Image.decode(fixture(`orientation-${orientation}.avif`));
              assert.strictEqual(decoded.orientation, 1, what);
              const { raster } = decoded;
              assert.strictEqual(`${raster.width}x${raster.height}`, "64x32", what);
              assertNear(pixelAt(raster, 8, 8), red, 24, `${what} top left`);
              assertNear(pixelAt(raster, 56, 8), green, 24, `${what} top right`);
              assertNear(pixelAt(raster, 8, 24), blue, 24, `${what} bottom left`);
              assertNear(pixelAt(raster, 56, 24), white, 24, `${what} bottom right`);
            }),
          ),
        );

        it.effect("converts Display P3 to sRGB, whichever format carries the profile", () =>
          each(["display-p3.jpg", "display-p3.png", "display-p3.webp", "display-p3.avif"], (file) =>
            Effect.gen(function* () {
              const { raster } = yield* Image.decode(fixture(file));
              assertPatches(raster, file);
            }),
          ),
        );

        it.effect("refuses an animated image unless asked for its first frame", () =>
          each(["animated.gif", "animated.webp", "animated.png", "animated.avif"], (file) =>
            Effect.gen(function* () {
              const encoded = yield* Encoded.fromBytes(fixture(file));
              assert.strictEqual(Encoded.frameCount(encoded), 3, file);
              const error = yield* Effect.flip(Image.process(fixture(file), [], { format: "png" }));
              assert.strictEqual(error._tag, "UnsupportedOperation", file);
              // A backend may not read a format, or its animations, at all.
              const first = yield* Effect.result(
                Image.decode(fixture(file), { animated: "firstFrame" }),
              );
              Result.match(first, {
                onSuccess: ({ raster }) => {
                  assert.strictEqual(text(Raster.size(raster)), "32x32", file);
                  assertNear(pixelAt(raster, 16, 16), red, 6, file);
                },
                onFailure: (failure) =>
                  assert.include(["UnsupportedFormat", "DecodeError"], failure._tag, file),
              });
            }),
          ),
        );

        it.effect("decodes the first frame of an APNG when asked", () =>
          Effect.gen(function* () {
            const { raster } = yield* Image.decode(fixture("animated.png"), {
              animated: "firstFrame",
            });
            assertNear(pixelAt(raster, 16, 16), red, 6, "APNG");
          }),
        );

        it.effect("reads the decoded and displayed sizes from the header without decoding", () =>
          each(
            [
              "photo.jpg",
              "orientation-6.jpg",
              "orientation-6.avif",
              "orientation-7.avif",
              "small.png",
              "small.webp",
              "small.avif",
            ],
            (file) =>
              Effect.gen(function* () {
                const encoded = yield* Encoded.fromBytes(fixture(file));
                const { raster, orientation } = yield* Image.decode(fixture(file));
                const upright = yield* Image.transform(
                  raster,
                  [Transform.autoOrient()],
                  orientation,
                );
                assert.deepStrictEqual(
                  Option.map(Encoded.dimensions(encoded), text),
                  Option.some(text(Raster.size(raster))),
                  `${file} decoded`,
                );
                assert.deepStrictEqual(
                  Option.map(Encoded.displayedSize(encoded), text),
                  Option.some(text(Raster.size(upright))),
                  `${file} displayed`,
                );
              }),
          ),
        );

        it.effect("refuses a header that declares too many pixels before decoding it", () =>
          Effect.gen(function* () {
            const jpeg = fixture("photo.jpg");
            const bombs = [
              // IHDR claims 30000 × 30000.
              patched(fixture("small.png"), 16, [0, 0, 0x75, 0x30, 0, 0, 0x75, 0x30]),
              // The start of frame claims 65535 × 65535.
              patched(jpeg, startOfFrame(jpeg) + 5, [0xff, 0xff, 0xff, 0xff]),
            ];
            yield* each(bombs, (bomb) =>
              Effect.gen(function* () {
                const error = yield* Effect.flip(Image.decode(bomb));
                assert.strictEqual(error._tag, "ResourceLimitExceeded");
              }),
            );
          }),
        );

        it.effect("honours a lower pixel limit", () =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(
              Image.decode(fixture("small.png")).pipe(
                Effect.provideService(Limits.Limits, { maxPixels: 120 * 80 - 1 }),
              ),
            );
            assert.strictEqual(error._tag, "ResourceLimitExceeded");
            const tooBig = yield* Effect.flip(
              Image.transform(pattern, [Transform.resize({ width: 100, height: 100 })]).pipe(
                Effect.provideService(Limits.Limits, { maxPixels: 9999 }),
              ),
            );
            assert.strictEqual(tooBig._tag, "ResourceLimitExceeded");
          }),
        );

        it.effect("fails with InvalidTransform for a size that is not a whole number", () =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(
              Image.process(fixture("small.png"), [Transform.resize({ width: 0 })], {
                format: "png",
              }),
            );
            assert.strictEqual(error._tag, "InvalidTransform");
          }),
        );

        it.effect("fails with DecodeError on corrupt data", () =>
          Effect.gen(function* () {
            const corrupt = fixture("photo.jpg").slice(0, 600);
            corrupt.fill(0x55, 200);
            const error = yield* Effect.flip(Image.decode(corrupt));
            assert.strictEqual(error._tag, "DecodeError");
          }),
        );

        it.effect("fails with UnsupportedFormat on bytes that are not an image", () =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(
              Image.decode(new TextEncoder().encode("plain text, not pixels")),
            );
            assert.strictEqual(error._tag, "UnsupportedFormat");
          }),
        );
      });

      describe("exact operations", () => {
        it.effect("crop, rotate, flip and pad match the core reference byte for byte", () =>
          Effect.gen(function* () {
            const cases: ReadonlyArray<readonly [string, Transform.Transform, Raster.RasterImage]> =
              [
                [
                  "crop",
                  Transform.crop(1, 1, 3, 2),
                  unwrap(Raster.crop(pattern, Geometry.rect(1, 1, 3, 2))),
                ],
                ["rotate 90", Transform.rotate(90), Raster.rotate(pattern, 90)],
                ["rotate 180", Transform.rotate(180), Raster.rotate(pattern, 180)],
                ["rotate 270", Transform.rotate(270), Raster.rotate(pattern, 270)],
                [
                  "flip horizontal",
                  Transform.flip("horizontal"),
                  Raster.flip(pattern, "horizontal"),
                ],
                ["flip vertical", Transform.flip("vertical"), Raster.flip(pattern, "vertical")],
                [
                  "pad",
                  Transform.pad(
                    { top: 1, right: 2, bottom: 3, left: 4 },
                    Color.rgb8(10, 20, 30, 0.5),
                  ),
                  unwrap(
                    Raster.pad(
                      pattern,
                      { top: 1, right: 2, bottom: 3, left: 4 },
                      Color.rgb8(10, 20, 30, 0.5),
                    ),
                  ),
                ],
                [
                  "nearest resize",
                  Transform.resize({ width: 10, height: 7, fit: "fill", kernel: "nearest" }),
                  unwrap(Raster.resizeNearest(pattern, 10, 7)),
                ],
              ];
            yield* each(cases, ([what, step, expected]) =>
              Effect.gen(function* () {
                sameBytes(yield* Image.transform(pattern, [step]), expected, what);
              }),
            );
          }),
        );
      });

      describe("resample", () => {
        it.effect("downscales close to the sharp lanczos3 reference", () =>
          Effect.gen(function* () {
            const photo = yield* Image.decode(fixture("photo.jpg"));
            const reference = yield* Image.decode(fixture("photo-300x200-lanczos3.png"));
            const resized = yield* Image.transform(photo.raster, [
              Transform.resize({ width: 300, height: 200, fit: "fill" }),
            ]);
            assert.isBelow(meanError(resized, reference.raster), 2);
          }),
        );

        it.effect("keeps a uniform translucent colour uniform with every kernel", () =>
          Effect.gen(function* () {
            const flat = unwrap(Raster.fill(40, 30, Color.rgb8(200, 100, 50, 0.5)));
            yield* each(Transform.Kernel.literals, (kernel) =>
              each(
                [
                  [17, 11],
                  [97, 61],
                ] as const,
                ([width, height]) =>
                  Effect.gen(function* () {
                    const resized = yield* Image.transform(flat, [
                      Transform.resize({ width, height, fit: "fill", kernel }),
                    ]);
                    assert.strictEqual(
                      `${resized.width}x${resized.height}`,
                      `${width}x${height}`,
                      kernel,
                    );
                    assertNear(pixelAt(resized, 0, 0), [200, 100, 50, 128], 2, `${kernel} corner`);
                    assertNear(
                      pixelAt(resized, Math.floor(width / 2), Math.floor(height / 2)),
                      [200, 100, 50, 128],
                      2,
                      `${kernel} centre`,
                    );
                  }),
              ),
            );
          }),
        );
      });

      describe("encode", () => {
        it.effect("round-trips losslessly through PNG and lossless WebP", () =>
          Effect.gen(function* () {
            const { raster } = yield* Image.decode(fixture("small.png"));
            yield* each(["png", "webp"] as const, (format) =>
              Effect.gen(function* () {
                const encoded = yield* Image.encode(raster, { format, lossless: true });
                assert.strictEqual(encoded.mediaType, MediaType.imageFormatMediaType[format]);
                sameBytes((yield* Image.decode(encoded.bytes)).raster, raster, format);
              }),
            );
          }),
        );

        it.effect("encodes JPEG, WebP and AVIF that decode close to the source", () =>
          Effect.gen(function* () {
            const { raster } = yield* Image.decode(fixture("photo.jpg"));
            yield* each(["jpeg", "webp", "avif"] as const, (format) =>
              Effect.gen(function* () {
                const encoded = yield* Image.encode(raster, { format });
                const sniffed = yield* Encoded.fromBytes(encoded.bytes);
                assert.strictEqual(
                  sniffed.mediaType,
                  MediaType.imageFormatMediaType[format],
                  format,
                );
                assert.isBelow(
                  meanError((yield* Image.decode(encoded.bytes)).raster, raster),
                  4,
                  format,
                );
              }),
            );
          }),
        );

        it.effect("fails with UnsupportedFormat for a format it cannot write", () =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(Image.encode(pattern, { format: "jxl" }));
            assert.strictEqual(error._tag, "UnsupportedFormat");
          }),
        );

        it.effect("fails with EncodeError for a quality outside 1 to 100", () =>
          each([0, 101, 50.5, Number.NaN], (quality) =>
            Effect.gen(function* () {
              const error = yield* Effect.flip(Image.encode(pattern, { format: "jpeg", quality }));
              assert.strictEqual(error._tag, "EncodeError", String(quality));
            }),
          ),
        );

        it.effect("refuses an encoder setting it cannot honour, by name", () =>
          each(settingExamples, ({ setting, options }) =>
            each(["jpeg", "png", "webp", "avif"] as const, (format) =>
              Effect.gen(function* () {
                const honoured =
                  encoderSettings === "honoured" &&
                  Array.some(settingFormats[setting], (candidate) => candidate === format);
                const result = yield* Effect.result(Image.encode(pattern, { format, ...options }));
                const outcome = Result.match(result, {
                  onFailure: (error) =>
                    Schema.is(MediaError.EncodeError)(error) && error.reason.includes(setting)
                      ? "refused"
                      : error.message,
                  onSuccess: () => "honoured",
                });
                assert.strictEqual(
                  outcome,
                  honoured ? "honoured" : "refused",
                  `${format} ${setting}`,
                );
              }),
            ),
          ),
        );

        it.effect("fails with EncodeError for an effort outside 1 to 10", () =>
          each([0, 11, 2.5, Number.NaN], (effort) =>
            Effect.gen(function* () {
              const error = yield* Effect.flip(Image.encode(pattern, { format: "webp", effort }));
              assert.strictEqual(error._tag, "EncodeError", String(effort));
            }),
          ),
        );

        if (encoderSettings === "honoured") {
          it.effect("stores a JPEG progressively or in one pass, as asked", () =>
            each([true, false], (progressive) =>
              Effect.gen(function* () {
                const { bytes } = yield* Image.encode(pattern, { format: "jpeg", progressive });
                assert.strictEqual(bytes[startOfFrame(bytes) + 1] === 0xc2, progressive);
              }),
            ),
          );

          it.effect("stores colour at the resolution asked for", () =>
            each(["jpeg", "avif"] as const, (format) =>
              each(["4:2:0", "4:4:4"] as const, (chromaSubsampling) =>
                Effect.gen(function* () {
                  const encoded = yield* Image.encode(pattern, { format, chromaSubsampling });
                  assert.strictEqual(chromaOf(encoded), chromaSubsampling, format);
                }),
              ),
            ),
          );

          it.effect("spends effort on a smaller file", () =>
            Effect.gen(function* () {
              const { raster } = yield* Image.decode(fixture("photo-300x200-lanczos3.png"));
              yield* each(["webp", "avif"] as const, (format) =>
                Effect.gen(function* () {
                  const fast = yield* Image.encode(raster, { format, effort: 1 });
                  const slow = yield* Image.encode(raster, { format, effort: 10 });
                  assert.isBelow(slow.bytes.length, fast.bytes.length, format);
                }),
              );
            }),
          );

          it.effect("refuses to discard colour from a lossless image", () =>
            Effect.gen(function* () {
              const error = yield* Effect.flip(
                Image.encode(pattern, {
                  format: "avif",
                  lossless: true,
                  chromaSubsampling: "4:2:0",
                }),
              );
              assert.strictEqual(error._tag, "EncodeError");
            }),
          );
        }
      });

      describe("thumbnails", () => {
        it.effect("fits an image upright inside a box, without enlarging it", () =>
          Effect.gen(function* () {
            // Stored 32x64; upright it is 64x32.
            const turned = fixture("orientation-6.jpg");
            assert.strictEqual(yield* thumbnailSize(turned, { width: 8, height: 8 }), "8x4");
            assert.strictEqual(yield* thumbnailSize(turned, { width: 32 }), "32x16");
            assert.strictEqual(
              yield* thumbnailSize(turned, { width: 1000, height: 1000 }),
              "64x32",
            );
          }),
        );

        it.effect("makes a thumbnail close to a decode and resize", () =>
          Effect.gen(function* () {
            const image = yield* Image.thumbnail(
              fixture("photo.jpg"),
              { width: 300 },
              { format: "png" },
            );
            const { raster } = yield* Image.decode(image.bytes);
            const { raster: expected } = yield* Image.decode(fixture("photo-300x200-lanczos3.png"));
            assert.isBelow(meanError(raster, expected), 4);
          }),
        );

        it.effect("refuses a thumbnail of an animation unless asked for its first frame", () =>
          Effect.gen(function* () {
            // The one animation that every backend can take a frame from.
            const bytes = fixture("animated.png");
            const options = { format: "png" } as const;
            const error = yield* Effect.flip(Image.thumbnail(bytes, { width: 8 }, options));
            assert.strictEqual(error._tag, "UnsupportedOperation");
            const image = yield* Image.thumbnail(bytes, { width: 8 }, options, {
              animated: "firstFrame",
            });
            assert.strictEqual(text((yield* Image.decode(image.bytes)).raster), "8x8");
          }),
        );

        it.effect("fails with InvalidDimensions for a box that is not whole pixels", () =>
          each([{ width: 0 }, { width: 8.5 }, { width: 8, height: -1 }], (box) =>
            Effect.gen(function* () {
              const error = yield* Effect.flip(
                Image.thumbnail(fixture("small.png"), box, { format: "png" }),
              );
              assert.strictEqual(error._tag, "InvalidDimensions");
            }),
          ),
        );

        it.effect("turns a photo into WebP and AVIF at several widths", () =>
          Effect.gen(function* () {
            const widths = [160, 480, 1024];
            const outputs = yield* Image.variants(
              fixture("photo.jpg"),
              Array.flatMap(widths, (width) =>
                Array.map(["webp", "avif"] as const, (format) => ({
                  pipeline: [
                    Transform.autoOrient(),
                    Transform.resize({ width, withoutEnlargement: true }),
                  ],
                  options: { format },
                  width,
                })),
              ),
            );
            assert.strictEqual(outputs.length, 6);
            yield* each(outputs, ({ variant, image }) =>
              Effect.gen(function* () {
                assert.strictEqual(
                  image.mediaType,
                  MediaType.imageFormatMediaType[variant.options.format],
                );
                const { raster } = yield* Image.decode(image.bytes);
                assert.strictEqual(
                  `${raster.width}x${raster.height}`,
                  `${variant.width}x${Math.round((variant.width * 2) / 3)}`,
                );
              }),
            );
          }),
        );

        it.effect("gives each variant the output it would get on its own", () =>
          Effect.gen(function* () {
            const bytes = fixture("orientation-6.jpg");
            const list = [
              { pipeline: [Transform.autoOrient(), Transform.resize({ width: 8 })] },
              { pipeline: [Transform.autoOrient(), Transform.flip("horizontal")] },
              { pipeline: [Transform.autoOrient()] },
              { pipeline: [Transform.rotate(90)] },
            ].map(({ pipeline }) => ({ pipeline, options: { format: "png" as const } }));
            const outputs = yield* Image.variants(bytes, list);
            yield* each(outputs, ({ variant, image }) =>
              Effect.gen(function* () {
                const alone = yield* Image.process(bytes, variant.pipeline, variant.options);
                assert.deepStrictEqual(image.bytes, alone.bytes);
              }),
            );
          }),
        );

        it.effect("crops to fill square thumbnails", () =>
          Effect.gen(function* () {
            const square = yield* Image.process(
              fixture("photo.jpg"),
              [Transform.resize({ width: 200, height: 200 })],
              {
                format: "webp",
              },
            );
            const { raster } = yield* Image.decode(square.bytes);
            assert.strictEqual(`${raster.width}x${raster.height}`, "200x200");
          }),
        );
      });
    });
  });
};
