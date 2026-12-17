import { assert, describe, it } from "@effect/vitest";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Effect from "effect/Effect";
import * as WasmBackend from "../src/WasmBackend.ts";
import * as WasmNode from "../src/WasmNode.ts";

describe("WasmBackend", () => {
  it.effect("fails with BackendUnavailable when a codec cannot load", () =>
    Effect.gen(function* () {
      const modules = yield* WasmNode.modules;
      const error = yield* Effect.flip(WasmBackend.make({ ...modules, png: modules.avifDecode }));
      assert.instanceOf(error, MediaError.BackendUnavailable);
      assert.strictEqual(error.backend, "wasm");
    }),
  );
});
