import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Encoded from "../src/Encoded.ts";
import * as Image from "../src/Image.ts";
import { ImageBackend } from "../src/ImageBackend.ts";
import * as Limits from "../src/Limits.ts";
import * as MediaError from "../src/MediaError.ts";
import * as MediaType from "../src/MediaType.ts";
import * as Raster from "../src/Raster.ts";
import * as Transform from "../src/Transform.ts";

// A PNG signature and IHDR chunk declaring the size; enough for the core to
// sniff the format and read the declared dimensions.
const pngHeader = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // "IHDR"
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[24] = 8; // bit depth
  return bytes;
};

const rasterOf = (width: number, height: number): Raster.RasterImage =>
  Result.match(Raster.make(width, height, new Uint8Array(width * height * 4)), {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (raster) => raster,
  });

const encodedBytes = new Uint8Array([1, 2, 3]);

// A backend that decodes to a fixed small raster, records every `apply` and
// encodes to fixed bytes, so tests never allocate a large image.
const stubBackend = (raster: Raster.RasterImage) => {
  const applied: Array<Transform.Operation> = [];
  const backend = {
    name: "stub",
    decode: () => Effect.succeed(raster),
    encode: () =>
      Effect.succeed(
        new Encoded.EncodedImage({
          bytes: encodedBytes,
          mediaType: MediaType.imageFormatMediaType.png,
        }),
      ),
    apply: (_image: Raster.RasterImage, operation: Transform.Operation) =>
      Effect.sync(() => {
        applied.push(operation);
        return raster;
      }),
  };
  return { backend, applied };
};

describe("Image", () => {
  it.effect("process and variants both refuse a resize past a lowered limit", () => {
    const { backend, applied } = stubBackend(rasterOf(100, 100));
    return Effect.gen(function* () {
      const input = pngHeader(100, 100);
      // 400 × 400 is 160,000 pixels, over a limit of 20,000.
      const pipeline = [Transform.resize({ width: 400, height: 400 })];
      const options = { format: "png" } as const;
      const processError = yield* Effect.flip(Image.process(input, pipeline, options));
      const variantsError = yield* Effect.flip(Image.variants(input, [{ pipeline, options }]));
      assert.isTrue(processError instanceof MediaError.ResourceLimitExceeded);
      assert.isTrue(variantsError instanceof MediaError.ResourceLimitExceeded);
      assert.isTrue(Array.isReadonlyArrayEmpty(applied));
    }).pipe(
      Effect.provideService(ImageBackend, backend),
      Effect.provideService(Limits.Limits, { maxPixels: 20_000 }),
    );
  });

  it.effect(
    "process and variants both accept a plan over 50 megapixels under a raised limit",
    () => {
      const { backend, applied } = stubBackend(rasterOf(100, 100));
      return Effect.gen(function* () {
        const input = pngHeader(100, 100);
        // 8000 × 8000 is 64 megapixels: over the default 50 million, under 100 million.
        const pipeline = [Transform.resize({ width: 8000, height: 8000 })];
        const options = { format: "png" } as const;
        const processed = yield* Image.process(input, pipeline, options);
        const variants = yield* Image.variants(input, [{ pipeline, options }]);
        assert.deepStrictEqual([...processed.bytes], [...encodedBytes]);
        assert.deepStrictEqual(
          variants.map(({ image }) => image.bytes),
          [encodedBytes],
        );
        assert.isTrue(Array.isReadonlyArrayNonEmpty(applied));
      }).pipe(
        Effect.provideService(ImageBackend, backend),
        Effect.provideService(Limits.Limits, { maxPixels: 100_000_000 }),
      );
    },
  );
});
