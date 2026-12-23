import { describe, layer } from "@effect/vitest";
import { assertPatches, fixture, suite } from "@thomasfosterau/effect-media-conformance";
import * as Image from "@thomasfosterau/effect-media/Image";
import * as Effect from "effect/Effect";
import * as SharpBackend from "../src/SharpBackend.ts";

suite("sharp", SharpBackend.layer);

describe("colour codes", () => {
  layer(SharpBackend.layer)((it) => {
    it.effect("converts an AVIF that declares Display P3 without a profile", () =>
      Effect.gen(function* () {
        const { raster } = yield* Image.decode(fixture("display-p3-nclx.avif"));
        assertPatches(raster, "nclx");
      }),
    );
  });
});
