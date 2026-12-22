import { assert, describe, it } from "@effect/vitest";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Effect from "effect/Effect";
import * as WasmSvg from "../src/WasmSvg.ts";

// resvg loads once per process, so this runs in a file of its own, before any load succeeds.
describe("WasmSvg.make", () => {
  it.effect("fails with BackendUnavailable when eager and resvg cannot load", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        WasmSvg.make(async () => WebAssembly.compile(new Uint8Array([0])), { eager: true }),
      );
      assert.instanceOf(error, MediaError.BackendUnavailable);
    }),
  );
});
