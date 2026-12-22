import { assert, describe, layer } from "@effect/vitest";
import * as Image from "@thomasfosterau/effect-media/Image";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import * as ThumbHash from "@thomasfosterau/effect-media/ThumbHash";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as SharpBackend from "../src/SharpBackend.ts";

// The core has no PNG decoder, so the data URL check lives here: sharp reads
// back the PNG that ThumbHash.toDataUrl writes.
describe("ThumbHash", () => {
  layer(SharpBackend.layer)((it) => {
    it.effect("toDataUrl decodes to the same pixels as ThumbHash.decode", () =>
      Effect.gen(function* () {
        const data = new Uint8Array(16 * 12 * 4);
        for (let y = 0; y < 12; y++) {
          for (let x = 0; x < 16; x++) {
            const i = (y * 16 + x) * 4;
            data[i] = Math.round((x / 15) * 255);
            data[i + 1] = Math.round((y / 11) * 255);
            data[i + 2] = 128;
            data[i + 3] = 255;
          }
        }
        const raster = yield* Effect.fromResult(Raster.make(16, 12, data));
        const hash = ThumbHash.encode(raster);
        const url = yield* Effect.fromResult(ThumbHash.toDataUrl(hash));
        const prefix = "data:image/png;base64,";
        assert.isTrue(url.startsWith(prefix));
        const png = yield* Effect.fromResult(Base64.decode(url.slice(prefix.length)));
        const fromPng = yield* Image.decode(png);
        const direct = yield* Effect.fromResult(ThumbHash.decode(hash));
        assert.strictEqual(fromPng.raster.width, direct.width);
        assert.strictEqual(fromPng.raster.height, direct.height);
        assert.deepStrictEqual(
          globalThis.Array.from(fromPng.raster.data),
          globalThis.Array.from(direct.data),
        );
        assert.isTrue(Result.isSuccess(ThumbHash.decode(hash)));
      }),
    );
  });
});
