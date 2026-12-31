import { assert, describe, it, layer } from "@effect/vitest";
import { fixture } from "@thomasfosterau/effect-media-conformance";
import * as Encoded from "@thomasfosterau/effect-media/Encoded";
import * as Image from "@thomasfosterau/effect-media/Image";
import { ImageBackend } from "@thomasfosterau/effect-media/ImageBackend";
import * as Limits from "@thomasfosterau/effect-media/Limits";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Effect from "effect/Effect";
import * as CloudflareImagesBackend from "../src/CloudflareImagesBackend.ts";
import * as Binding from "./binding.ts";

const sizeOf = (bytes: Uint8Array) =>
  Image.decode(bytes).pipe(Effect.map(({ raster }) => `${raster.width}x${raster.height}`));

describe("thumbnail", () => {
  const { binding, log } = Binding.make();

  layer(CloudflareImagesBackend.layer(binding))((withBackend) => {
    withBackend.effect("asks Cloudflare for one scale-down, fitted upright in the box", () =>
      Effect.gen(function* () {
        log.length = 0;
        // Stored 32x64; upright it is 64x32.
        const image = yield* CloudflareImagesBackend.thumbnail(
          binding,
          fixture("orientation-6.jpg"),
          { width: 8, height: 8 },
          { format: "webp" },
        );
        assert.deepStrictEqual(log, [{ width: 8, height: 8, fit: "scale-down" }]);
        assert.strictEqual(yield* sizeOf(image.bytes), "8x4");
      }),
    );

    withBackend.effect("bounds only the width when no height is given", () =>
      Effect.gen(function* () {
        log.length = 0;
        yield* CloudflareImagesBackend.thumbnail(
          binding,
          fixture("small.png"),
          { width: 10_000 },
          { format: "png" },
        );
        assert.deepStrictEqual(log, [{ width: 10_000, fit: "scale-down" }]);
      }),
    );
  });

  it.effect("refuses an animated image before calling Cloudflare, unless asked for one frame", () =>
    Effect.gen(function* () {
      log.length = 0;
      const bytes = fixture("animated.gif");
      const error = yield* Effect.flip(
        CloudflareImagesBackend.thumbnail(binding, bytes, { width: 8 }, { format: "webp" }),
      );
      assert.instanceOf(error, MediaError.UnsupportedOperation);
      assert.deepStrictEqual(log, []);
      const image = yield* CloudflareImagesBackend.thumbnail(
        binding,
        bytes,
        { width: 8 },
        { format: "webp" },
        { animated: "firstFrame" },
      );
      assert.strictEqual(Encoded.frameCount(image), 1);
    }),
  );

  it.effect("shrinks a photo too large for the Worker to decode, up to Cloudflare's limit", () =>
    Effect.gen(function* () {
      const photo = fixture("photo.jpg"); // 1200x800
      const shrunk = Image.thumbnail(photo, { width: 8 }, { format: "webp" });
      const provided = Effect.provideService(ImageBackend, CloudflareImagesBackend.make(binding));
      const tight = Effect.provideService(Limits.Limits, { maxPixels: 1000 });
      const refused = yield* Effect.flip(Image.decode(photo).pipe(provided, tight));
      assert.instanceOf(refused, MediaError.ResourceLimitExceeded);
      assert.strictEqual(
        yield* shrunk.pipe(
          Effect.flatMap((image) => sizeOf(image.bytes)),
          provided,
          tight,
        ),
        "8x5",
      );

      log.length = 0;
      const huge = photo.slice();
      const frame = huge.findIndex((byte, index) => byte === 0xff && huge[index + 1] === 0xc0);
      huge.set([0x4e, 0x20, 0x4e, 0x20], frame + 5); // 20,000 each way
      const error = yield* Effect.flip(
        Image.thumbnail(huge, { width: 8 }, { format: "webp" }).pipe(provided),
      );
      assert.instanceOf(error, MediaError.ResourceLimitExceeded);
      assert.deepStrictEqual(log, []);
    }),
  );

  it.effect("rejects a box that isn't whole pixels before calling Cloudflare", () =>
    Effect.gen(function* () {
      log.length = 0;
      const error = yield* Effect.flip(
        CloudflareImagesBackend.thumbnail(
          binding,
          fixture("small.png"),
          { width: 0 },
          {
            format: "png",
          },
        ),
      );
      assert.instanceOf(error, MediaError.InvalidDimensions);
      assert.deepStrictEqual(log, []);
    }),
  );
});

describe("encode", () => {
  layer(CloudflareImagesBackend.layer(Binding.make().binding))((withBackend) => {
    withBackend.effect("refuses lossless AVIF, which Cloudflare cannot write", () =>
      Effect.gen(function* () {
        const { raster } = yield* Image.decode(fixture("small.png"));
        const error = yield* Effect.flip(Image.encode(raster, { format: "avif", lossless: true }));
        assert.instanceOf(error, MediaError.EncodeError);
      }),
    );
  });
});
