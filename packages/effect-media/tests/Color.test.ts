import { assert, describe, it } from "@effect/vitest";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Color from "../src/Color.ts";

const Unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const assertClose = (
  actual: ReadonlyArray<number>,
  expected: ReadonlyArray<number>,
  epsilon = 1e-4,
) => {
  assert.strictEqual(actual.length, expected.length);
  actual.forEach((value, index) => {
    assert.isTrue(
      Math.abs(value - (expected[index] ?? Number.NaN)) <= epsilon,
      `${actual.join(", ")} ≉ ${expected.join(", ")}`,
    );
  });
};

const ok = (input: string): Color.Color =>
  Result.match(Color.parse(input), {
    onSuccess: (color) => color,
    onFailure: (error) => assert.fail(error.message),
  });

describe("Color", () => {
  describe("convert", () => {
    it("matches the CSS Color 4 reference values for sRGB red", () => {
      const red = Color.srgb(1, 0, 0);
      assertClose(Color.convert(red, "oklab").coords, [0.627955, 0.224863, 0.125846]);
      assertClose(Color.convert(red, "oklch").coords, [0.627955, 0.257683, 29.2339], 1e-3);
      assertClose(Color.convert(red, "display-p3").coords, [0.917488, 0.200287, 0.138561]);
      assertClose(
        Color.convert(Color.srgb(0.5, 0.5, 0.5), "srgb-linear").coords,
        [0.214041, 0.214041, 0.214041],
      );
    });

    it("gives achromatic colours a hue of zero", () => {
      assert.strictEqual(Color.convert(Color.white, "oklch").coords[2], 0);
    });

    it("keeps alpha", () => {
      assert.strictEqual(Color.convert(Color.srgb(1, 0, 0, 0.25), "oklch").alpha, 0.25);
    });

    it.prop("round-trips sRGB through every space", [Unit, Unit, Unit], ([radius, gain, bound]) => {
      const color = Color.srgb(radius, gain, bound);
      Color.ColorSpace.literals.forEach((space) => {
        assertClose(Color.convert(Color.convert(color, space), "srgb").coords, [
          radius,
          gain,
          bound,
        ]);
      });
    });

    it("keeps out-of-gamut values instead of clipping them", () => {
      const p3Green = Color.make("display-p3", [0, 1, 0]);
      const inSrgb = Color.convert(p3Green, "srgb");
      assert.isFalse(Color.inGamut(p3Green));
      assert.isTrue(Color.inGamut(p3Green, "display-p3"));
      assert.isTrue(inSrgb.coords[0] < 0);
      assertClose(Color.convert(inSrgb, "display-p3").coords, [0, 1, 0]);
    });
  });

  describe("parse", () => {
    it("parses hex in all four lengths", () => {
      assert.deepStrictEqual(Color.toRgba8(ok("#f80")), [255, 136, 0, 255]);
      assert.deepStrictEqual(Color.toRgba8(ok("#f808")), [255, 136, 0, 136]);
      assert.deepStrictEqual(Color.toRgba8(ok("#FF8800")), [255, 136, 0, 255]);
      assert.deepStrictEqual(Color.toRgba8(ok("#ff880080")), [255, 136, 0, 128]);
    });

    it("parses rgb() in comma and space syntax, with percentages", () => {
      assert.deepStrictEqual(Color.toRgba8(ok("rgb(255, 0, 0)")), [255, 0, 0, 255]);
      assert.deepStrictEqual(Color.toRgba8(ok("rgba(255, 0, 0, 0.5)")), [255, 0, 0, 128]);
      assert.deepStrictEqual(Color.toRgba8(ok("rgb(100% 50% 0% / 50%)")), [255, 128, 0, 128]);
    });

    it("parses oklch(), oklab() and color()", () => {
      assert.deepStrictEqual(ok("oklch(0.7 0.1 250deg)").coords, [0.7, 0.1, 250]);
      assert.deepStrictEqual(ok("oklch(70% 25% 250)").coords, [0.7, 0.1, 250]);
      assert.strictEqual(ok("oklab(0.5 0.1 -0.1)").space, "oklab");
      const p3 = ok("color(display-p3 1 0.5 0 / 0.25)");
      assert.strictEqual(p3.space, "display-p3");
      assert.deepStrictEqual(p3.coords, [1, 0.5, 0]);
      assert.strictEqual(p3.alpha, 0.25);
    });

    it("parses opaque color() without a slash alpha", () => {
      const p3 = ok("color(display-p3 1 0 0)");
      assert.strictEqual(p3.space, "display-p3");
      assert.deepStrictEqual([...p3.coords, p3.alpha], [1, 0, 0, 1]);
      const grey = ok("color(srgb 0.5 0.5 0.5)");
      assert.strictEqual(grey.space, "srgb");
      assert.deepStrictEqual([...grey.coords, grey.alpha], [0.5, 0.5, 0.5, 1]);
    });

    it("parses keywords", () => {
      assert.strictEqual(Color.toHex(ok("transparent")), "#00000000");
      assert.strictEqual(Color.toHex(ok(" White ")), "#ffffff");
    });

    it("rejects what it does not support", () => {
      [
        "",
        "#ff",
        "red",
        "rgb(1 2)",
        "rgb(1 2 3 4)",
        "rgb(1 2 3 / 2)",
        "color(oklch 1 2 3)",
        "hsl(0 0% 0%)",
      ].forEach((input) => {
        assert.isTrue(Result.isFailure(Color.parse(input)), input);
      });
    });

    it("fails, rather than throwing, on a number too large to represent", () => {
      ["oklch(7 1 1e990)", "color(srgb 1e400% 0 0)", "rgb(0 0 0 / 1e999)"].forEach((input) => {
        assert.isTrue(Result.isFailure(Color.parse(input)), input);
      });
    });

    it("takes time in proportion to the input's length", () => {
      const run = 200_000;
      const started = performance.now();
      [`rgba(1${" ".repeat(run)}0%,20%)`, `rgb(${"1".repeat(run)}x 0 0)`].forEach((input) => {
        assert.isTrue(Result.isFailure(Color.parse(input)));
      });
      // Quadratic matching takes well over ten seconds here.
      assert.isBelow(performance.now() - started, 2000);
    });

    // Opaque colours format without a slash alpha, so check alpha = 1 on every run too.
    it.prop(
      "round-trips through format",
      [Unit, Unit, Unit, Unit],
      ([radius, gain, second, first]) => {
        [first, 1].forEach((alpha) => {
          const parsed = ok(Color.format(Color.make("display-p3", [radius, gain, second], alpha)));
          assert.strictEqual(parsed.space, "display-p3");
          assertClose([...parsed.coords, parsed.alpha], [radius, gain, second, alpha], 1e-6);
        });
      },
    );
  });

  it("toHex clips to sRGB and omits opaque alpha", () => {
    assert.strictEqual(Color.toHex(Color.rgb8(255, 136, 0)), "#ff8800");
    assert.strictEqual(Color.toHex(Color.make("display-p3", [0, 1, 0])), "#00ff00");
  });
});
