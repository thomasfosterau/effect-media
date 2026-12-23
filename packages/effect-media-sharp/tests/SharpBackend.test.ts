import { assert, describe, layer } from "@effect/vitest";
import * as Color from "@thomasfosterau/effect-media/Color";
import { fixture } from "@thomasfosterau/effect-media-conformance";
import * as Geometry from "@thomasfosterau/effect-media/Geometry";
import * as Image from "@thomasfosterau/effect-media/Image";
import { ImageBackend } from "@thomasfosterau/effect-media/ImageBackend";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import { Operation } from "@thomasfosterau/effect-media/Transform";
import * as Effect from "effect/Effect";
import * as SharpBackend from "../src/SharpBackend.ts";

describe("SharpBackend", () => {
  layer(SharpBackend.layer)((it) => {
    it.effect("reports a libvips failure as TransformError, not a defect", () =>
      Effect.gen(function* () {
        const backend = yield* ImageBackend;
        const image = yield* Effect.fromResult(Raster.fill(4, 4, Color.black));
        // The plan never asks for a crop outside the image, so only a direct call reaches libvips' refusal.
        const error = yield* Effect.flip(
          backend.apply(image, Operation.make({ _tag: "Crop", rect: Geometry.rect(2, 2, 8, 8) })),
        );
        assert.instanceOf(error, MediaError.TransformError);
        assert.strictEqual(error.operation, "Crop");
      }),
    );

    // sharp's own libvips, which the tests use, has no HEVC decoder.
    it.effect("tells a HEIC this libvips cannot decode from one that is broken", () =>
      Effect.gen(function* () {
        const bytes = fixture("still.heic");
        const missing = yield* Effect.flip(Image.decode(bytes));
        assert.instanceOf(missing, MediaError.UnsupportedFormat);
        const thumbnail = yield* Effect.flip(
          Image.thumbnail(bytes, { width: 8 }, { format: "png" }),
        );
        assert.instanceOf(thumbnail, MediaError.UnsupportedFormat);
        const broken = yield* Effect.flip(Image.decode(bytes.slice(0, 200)));
        assert.instanceOf(broken, MediaError.DecodeError);
      }),
    );
  });
});
