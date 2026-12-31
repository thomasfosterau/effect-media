import { assert, layer } from "@effect/vitest";
import * as Encoded from "@thomasfosterau/effect-media/Encoded";
import * as ImageBackend from "@thomasfosterau/effect-media/ImageBackend";
import * as Limits from "@thomasfosterau/effect-media/Limits";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { fixture } from "@thomasfosterau/effect-media-conformance";
import * as WasmNode from "../src/WasmNode.ts";
import * as WasmSvg from "../src/WasmSvg.ts";

const fonts = [fixture("fonts/Caladea-Regular.ttf"), fixture("fonts/Caladea-Bold.ttf")];

const some = <A>(option: Option.Option<A>): A =>
  Option.match(option, { onNone: () => assert.fail("expected Some"), onSome: (value) => value });

const card = (title: string, subtitle: string, family = "Caladea") =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#f8fafc"/>
  <text x="90" y="250" fill="#0f172a" font-size="72" font-weight="700" font-family="${family}">${title}</text>
  <text x="90" y="340" fill="#475569" font-size="40" font-family="${family}">${subtitle}</text>
</svg>`;

// How many pixels in the band from `top` to `bottom` are darker than the background.
const inked = (raster: Raster.RasterImage, top: number, bottom: number): number =>
  Array.range(top * raster.width, bottom * raster.width - 1).filter(
    (index) => (raster.data[index * 4] ?? 255) < 200,
  ).length;

const square = (fill: string, extra = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="${fill}"/>${extra}</svg>`;

layer(Layer.merge(WasmNode.svgLayer({ fonts, maxBytes: 4096 }), WasmNode.layer))(
  "WasmSvg",
  (it) => {
    it.effect("renders a social card with a title and subtitle to PNG", () =>
      Effect.gen(function* () {
        const raster = yield* WasmSvg.render(card("A note on Effect", "Thomas Foster"));
        assert.deepStrictEqual([raster.width, raster.height], [1200, 630]);
        assert.isAbove(inked(raster, 190, 260), 1000); // the title
        assert.isAbove(inked(raster, 305, 350), 300); // the subtitle
        assert.strictEqual(inked(raster, 400, 630), 0);
        const png = yield* ImageBackend.ImageBackend.use((backend) =>
          backend.encode(raster, { format: "png" }),
        );
        const size = some(Encoded.dimensions(png));
        assert.deepStrictEqual([size.width, size.height], [1200, 630]);
      }),
    );

    it.effect("draws text in a missing family with a supplied font, and none without fonts", () =>
      Effect.gen(function* () {
        const fallback = yield* WasmSvg.render(card("Missing", "Font", "Nonexistent Sans"));
        assert.isAbove(inked(fallback, 190, 260), 500);
        const bare = yield* WasmSvg.make(async () => WasmNode.compileFile(WasmSvg.moduleFile));
        const raster = yield* bare.render(card("No", "Fonts"));
        assert.strictEqual(inked(raster, 0, 630), 0);
      }),
    );

    it.effect("returns straight alpha", () =>
      Effect.gen(function* () {
        const raster = yield* WasmSvg.render(square("rgba(255, 0, 0, 0.5)"));
        assert.deepStrictEqual(some(Raster.pixel(raster, 0, 0)), [255, 0, 0, 127]);
      }),
    );

    it.effect("scales to a width, keeping the aspect ratio", () =>
      Effect.gen(function* () {
        const raster = yield* WasmSvg.render(card("Scaled", "Down"), { width: 600 });
        assert.deepStrictEqual([raster.width, raster.height], [600, 315]);
      }),
    );

    it.effect("paints the background behind the document", () =>
      Effect.gen(function* () {
        const raster = yield* WasmSvg.render(square("none"), { background: "#00ff00" });
        assert.deepStrictEqual(some(Raster.pixel(raster, 1, 1)), [0, 255, 0, 255]);
      }),
    );

    it.effect("never fetches an external image", () =>
      Effect.gen(function* () {
        const raster = yield* WasmSvg.render(
          square("none", `<image href="https://example.com/x.png" width="4" height="4"/>`),
        );
        assert.deepStrictEqual(some(Raster.pixel(raster, 1, 1)), [0, 0, 0, 0]);
      }),
    );

    it.effect("refuses a document over the byte limit", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(WasmSvg.render(square("red", " ".repeat(5000))));
        assert.instanceOf(error, MediaError.ResourceLimitExceeded);
        assert.strictEqual(error.limit, "bytes");
      }),
    );

    it.effect("refuses output over the pixel limit before rendering it", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          WasmSvg.render(square("red"), { width: 20_000 }).pipe(
            Effect.provideService(Limits.Limits, { maxPixels: 1_000_000 }),
          ),
        );
        assert.instanceOf(error, MediaError.ResourceLimitExceeded);
        assert.strictEqual(error.limit, "pixels");
      }),
    );

    it.effect("fails with DecodeError on a malformed document", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(WasmSvg.render("<svg"));
        assert.instanceOf(error, MediaError.DecodeError);
        assert.strictEqual(error.mediaType, "image/svg+xml");
      }),
    );

    it.effect("rejects an invalid size, or both width and height", () =>
      Effect.gen(function* () {
        const both = yield* Effect.flip(WasmSvg.render(square("red"), { width: 8, height: 8 }));
        const zero = yield* Effect.flip(WasmSvg.render(square("red"), { width: 0 }));
        assert.instanceOf(both, MediaError.InvalidTransform);
        assert.instanceOf(zero, MediaError.InvalidTransform);
      }),
    );
  },
);
