import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Color from "../src/Color.ts";
import * as Geometry from "../src/Geometry.ts";
import * as Raster from "../src/Raster.ts";

const Side = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 }));

const unwrap = <A>(result: Result.Result<A, { readonly message: string }>): A =>
  Result.match(result, {
    onFailure: (error) => assert.fail(error.message),
    onSuccess: (value) => value,
  });

// Every pixel's RGBA bytes encode its position, so any misplaced pixel shows.
const numbered = (width: number, height: number): Raster.RasterImage =>
  Result.match(
    Raster.make(
      width,
      height,
      Uint8Array.from(Array.makeBy(width * height * 4, (index) => (index * 7 + 3) % 256)),
    ),
    { onFailure: (error) => assert.fail(error.message), onSuccess: (raster) => raster },
  );

const same = (left: Raster.RasterImage, right: Raster.RasterImage) => {
  assert.strictEqual(`${left.width}x${left.height}`, `${right.width}x${right.height}`);
  assert.deepStrictEqual(globalThis.Array.from(left.data), globalThis.Array.from(right.data));
};

describe("Raster", () => {
  it("fromPremultiplied divides colour by alpha, leaving opaque and clear pixels as they are", () => {
    const raster = unwrap(
      Raster.fromPremultiplied(
        4,
        1,
        Uint8Array.of(10, 20, 30, 255, 0, 0, 0, 0, 64, 32, 0, 128, 2, 1, 0, 3),
      ),
    );
    assert.deepStrictEqual(
      globalThis.Array.from(raster.data),
      [10, 20, 30, 255, 0, 0, 0, 0, 128, 64, 0, 128, 170, 85, 0, 3],
    );
  });

  it("make rejects a buffer of the wrong length and zero sizes", () => {
    assert.isTrue(Result.isFailure(Raster.make(2, 2, new Uint8Array(15))));
    assert.isTrue(Result.isFailure(Raster.make(0, 2, new Uint8Array(0))));
    assert.isTrue(Result.isFailure(Raster.fill(Raster.maxDimension + 1, 1, Color.black)));
  });

  it("pixel reads RGBA and is None outside the image", () => {
    const red = Result.match(Raster.fill(2, 2, Color.rgb8(255, 0, 0)), {
      onFailure: (error) => assert.fail(error.message),
      onSuccess: (raster) => raster,
    });
    assert.deepStrictEqual(Raster.pixel(red, 1, 1), Option.some([255, 0, 0, 255] as const));
    assert.isTrue(Option.isNone(Raster.pixel(red, 2, 0)));
  });

  it("treats a buffer at an unaligned offset like a copy of it", () => {
    const image = numbered(3, 2);
    const shifted = new Uint8Array(image.data.length + 1);
    shifted.set(image.data, 1);
    const view = Result.match(Raster.make(3, 2, shifted.subarray(1)), {
      onFailure: (error) => assert.fail(error.message),
      onSuccess: (raster) => raster,
    });
    same(Raster.rotate(view, 90), Raster.rotate(image, 90));
    same(Raster.flip(view, "horizontal"), Raster.flip(image, "horizontal"));
    same(unwrap(Raster.resizeNearest(view, 5, 3)), unwrap(Raster.resizeNearest(image, 5, 3)));
  });

  it("rotate 90 moves the top-left pixel to the top-right", () => {
    const image = numbered(3, 2);
    const turned = Raster.rotate(image, 90);
    assert.strictEqual(`${turned.width}x${turned.height}`, "2x3");
    assert.deepStrictEqual(Raster.pixel(turned, 1, 0), Raster.pixel(image, 0, 0));
    assert.deepStrictEqual(Raster.pixel(turned, 0, 0), Raster.pixel(image, 0, 1));
  });

  it.prop("four quarter turns and two flips are the identity", [Side, Side], ([width, height]) => {
    const image = numbered(width, height);
    same(Raster.rotate(Raster.rotate(Raster.rotate(Raster.rotate(image, 90), 90), 90), 90), image);
    same(Raster.rotate(Raster.rotate(image, 270), 90), image);
    same(Raster.rotate(Raster.rotate(image, 180), 180), image);
    same(Raster.flip(Raster.flip(image, "horizontal"), "horizontal"), image);
    same(Raster.flip(Raster.flip(image, "vertical"), "vertical"), image);
    // A half turn is both flips.
    same(Raster.rotate(image, 180), Raster.flip(Raster.flip(image, "horizontal"), "vertical"));
  });

  it.prop(
    "cropping out the padding gives the original back",
    [Side, Side, Side, Side],
    ([width, height, left, top]) => {
      const image = numbered(width, height);
      const padded = unwrap(Raster.pad(image, { top, left, right: 1, bottom: 2 }, Color.white));
      assert.deepStrictEqual(
        Raster.pixel(padded, 0, 0),
        Option.some([255, 255, 255, 255] as const),
      );
      same(unwrap(Raster.crop(padded, Geometry.rect(left, top, width, height))), image);
    },
  );

  it("resizeNearest repeats pixels when enlarging by a whole factor", () => {
    const image = numbered(2, 2);
    const big = unwrap(Raster.resizeNearest(image, 4, 4));
    assert.deepStrictEqual(Raster.pixel(big, 1, 1), Raster.pixel(image, 0, 0));
    assert.deepStrictEqual(Raster.pixel(big, 3, 2), Raster.pixel(image, 1, 1));
    same(unwrap(Raster.resizeNearest(big, 2, 2)), image);
  });

  it("crop, pad and resizeNearest fail rather than read past the image or throw", () => {
    const image = numbered(3, 2);
    // Past the bottom edge: the kernel would clamp and return transparent rows.
    assert.isTrue(Result.isFailure(Raster.crop(image, Geometry.rect(0, 1, 3, 2))));
    assert.isTrue(Result.isFailure(Raster.crop(image, Geometry.rect(1, 0, 3, 1))));
    assert.isTrue(Result.isFailure(Raster.resizeNearest(image, 0.5, 10)));
    assert.isTrue(Result.isFailure(Raster.resizeNearest(image, 0, 1)));
    assert.isTrue(
      Result.isFailure(Raster.pad(image, { top: -1, right: 0, bottom: 0, left: 0 }, Color.white)),
    );
    assert.isTrue(
      Result.isFailure(
        Raster.pad(image, { top: 0, right: Raster.maxDimension, bottom: 0, left: 0 }, Color.white),
      ),
    );
  });
});
