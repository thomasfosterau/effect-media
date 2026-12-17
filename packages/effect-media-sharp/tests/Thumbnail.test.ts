import { assert, describe, layer } from "@effect/vitest";
import { fixture } from "@thomasfosterau/effect-media-conformance";
import * as Image from "@thomasfosterau/effect-media/Image";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Effect from "effect/Effect";
import * as SharpBackend from "../src/SharpBackend.ts";

const sizeOf = (bytes: Uint8Array) =>
  Image.decode(bytes).pipe(Effect.map(({ raster }) => `${raster.width}x${raster.height}`));

describe("thumbnail", () => {
  layer(SharpBackend.layer)((it) => {
    it.effect("turns the image upright before fitting it in the box", () =>
      Effect.gen(function* () {
        // Stored 32x64; upright it is 64x32.
        const image = yield* SharpBackend.thumbnail(
          fixture("orientation-6.jpg"),
          { width: 8, height: 8 },
          { format: "png" },
        );
        assert.strictEqual(yield* sizeOf(image.bytes), "8x4");
      }),
    );

    it.effect("never enlarges", () =>
      Effect.gen(function* () {
        const bytes = fixture("small.png");
        const image = yield* SharpBackend.thumbnail(bytes, { width: 10_000 }, { format: "png" });
        assert.strictEqual(yield* sizeOf(image.bytes), yield* sizeOf(bytes));
      }),
    );

    it.effect("rejects a box that isn't whole pixels", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          SharpBackend.thumbnail(fixture("small.png"), { width: 0 }, { format: "png" }),
        );
        assert.instanceOf(error, MediaError.InvalidDimensions);
      }),
    );
  });
});
