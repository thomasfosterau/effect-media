import { assert, describe, layer } from "@effect/vitest";
import * as Image from "@thomasfosterau/effect-media/Image";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import * as ThumbHash from "@thomasfosterau/effect-media/ThumbHash";
import * as Array from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as SharpBackend from "../src/SharpBackend.ts";

// The core has no PNG decoder, so the data URL check lives here: sharp reads
// back the PNG that ThumbHash.toDataUrl writes.
describe("ThumbHash", () => {
  layer(SharpBackend.layer)((it) => {
    it.effect("toDataUrl decodes to the same pixels as ThumbHash.decode", () =>
      Effect.gen(function* () {
        const w = 16;
        const h = 12;
        const data = Uint8Array.from(
          Array.makeBy(w * h * 4, (i) => {
            const x = (i >> 2) % w;
            const y = Math.floor(i / (4 * w));
            return [Math.round((x / 15) * 255), Math.round((y / 11) * 255), 128, 255][i % 4] ?? 0;
          }),
        );
        const raster = yield* Effect.fromResult(Raster.make(w, h, data));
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
      }),
    );
  });
});
