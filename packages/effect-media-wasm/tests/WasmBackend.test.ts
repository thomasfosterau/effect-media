import { assert, describe, it, layer } from "@effect/vitest";
import * as ImageBackend from "@thomasfosterau/effect-media/ImageBackend";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import { Operation } from "@thomasfosterau/effect-media/Transform";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as WasmBackend from "../src/WasmBackend.ts";
import * as WasmNode from "../src/WasmNode.ts";

const pixel = Result.match(Raster.make(1, 1, new Uint8Array([255, 0, 0, 255]), "test"), {
  onFailure: (error) => assert.fail(error.message),
  onSuccess: (raster) => raster,
});

describe("WasmBackend", () => {
  it.effect("fails with BackendUnavailable at build when an eager codec cannot load", () =>
    Effect.gen(function* () {
      const modules = yield* WasmNode.modules;
      // A codec keeps its first initialisation for the process, so break one no other test uses.
      const error = yield* Effect.flip(
        WasmBackend.make({ ...modules, avifEncode: modules.avifDecode }, { eager: true }),
      );
      assert.instanceOf(error, MediaError.BackendUnavailable);
      assert.strictEqual(error.backend, "wasm");
    }),
  );

  it.effect("loads a codec only when an image needs it", () =>
    Effect.gen(function* () {
      const loaded: Array<string> = [];
      const backend = yield* WasmBackend.make((codec) => {
        loaded.push(codec);
        return WebAssembly.compile(new Uint8Array([0])); // never valid
      });
      assert.deepStrictEqual(loaded, []);
      const exit = yield* Effect.exit(backend.encode(pixel, { format: "png" }));
      assert.isTrue(Exit.hasDies(exit));
      assert.deepStrictEqual(loaded, ["png"]);
    }),
  );

  layer(WasmNode.layer)((withBackend) => {
    withBackend.effect("encodes with only the codecs it used", () =>
      Effect.gen(function* () {
        const backend = yield* ImageBackend.ImageBackend;
        const encoded = yield* backend.encode(pixel, { format: "png" });
        const decoded = yield* backend.decode(encoded);
        assert.deepStrictEqual([...decoded.data], [...pixel.data]);
      }),
    );

    withBackend.effect("encodes a raster that is a view into a larger buffer", () =>
      Effect.gen(function* () {
        const backend = yield* ImageBackend.ImageBackend;
        const buffer = new Uint8Array([9, 9, 9, 9, 0, 255, 0, 255, 9, 9, 9, 9]);
        const view = Result.match(Raster.make(1, 1, buffer.subarray(4, 8), "test"), {
          onFailure: (error) => assert.fail(error.message),
          onSuccess: (raster) => raster,
        });
        const decoded = yield* backend.decode(yield* backend.encode(view, { format: "png" }));
        assert.deepStrictEqual([...decoded.data], [0, 255, 0, 255]);
      }),
    );

    withBackend.effect("leaves the source raster alone through a transform and an encode", () =>
      Effect.gen(function* () {
        const backend = yield* ImageBackend.ImageBackend;
        const source = yield* backend.decode(yield* backend.encode(pixel, { format: "png" }));
        const before = [...source.data];
        const flipped = yield* backend.apply(
          source,
          Operation.cases.Flip.make({ axis: "horizontal" }),
        );
        yield* backend.encode(flipped, { format: "webp", lossless: true });
        yield* backend.encode(source, { format: "png" });
        assert.deepStrictEqual([...source.data], before);
      }),
    );
  });
});
