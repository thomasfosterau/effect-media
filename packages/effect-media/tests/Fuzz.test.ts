import { assert, describe, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Color from "../src/Color.ts";
import * as Encoded from "../src/Encoded.ts";
import * as Exif from "../src/Exif.ts";
import * as ThumbHash from "../src/ThumbHash.ts";
import { failingSeeds } from "./helpers/fuzz.ts";

/** Small files with EXIF: a JPEG and an AVIF, both turned by their orientation. */
const IMAGES = Array.map(
  [
    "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",
  ] as const,
  (text) => Result.getOrElse(Base64.decode(text), () => new Uint8Array()),
);

const HASHES = Array.map(
  ["1QcSHQRnh493V4dIh4eXh1h4kJUI", "YJqGPQw7sFlslqhFafSE+Q6oJ1h2iHB2Rw=="] as const,
  (text) => Result.getOrElse(Base64.decode(text), () => new Uint8Array()),
);

const COLORS = Array.map(
  [
    "#1a2B3c80",
    "rgba(255, 50%, 1.5e1, 20%)",
    "oklch(70% 0.1 250deg / .5)",
    "color(display-p3 1 0.5 -1e2 / 80%)",
    // Arguments as long as this show time that grows with the square of the input.
    `rgba(1${" ".repeat(60_000)}0%,20%)`,
  ] as const,
  (text) => new TextEncoder().encode(text),
);

describe("mutated bytes", () => {
  it("starts from samples that decode", () => {
    assert.deepStrictEqual(
      Array.map(IMAGES, (bytes) => Option.isSome(Exif.read(bytes))),
      [true, true],
    );
    assert.deepStrictEqual(
      Array.map(HASHES, (hash) => Result.isSuccess(ThumbHash.decode(hash))),
      [true, true],
    );
  });

  it.effect("EXIF that is read can be written, and what is written can be read", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* failingSeeds(IMAGES, (bytes: Uint8Array) =>
          Effect.gen(function* () {
            const exif = yield* Effect.fromOption(Exif.read(bytes));

            return Option.isSome(Exif.fromTiff(Exif.toTiff(exif)));
          }),
        ),
        [],
      );
    }),
  );

  it.effect("no location is left once it is stripped", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* failingSeeds(IMAGES, (bytes: Uint8Array) =>
          Effect.gen(function* () {
            const stripped = yield* Effect.fromResult(Exif.stripLocation(bytes));

            return Option.isNone(Option.flatMap(Exif.read(stripped), Exif.location));
          }),
        ),
        [],
      );
    }),
  );

  it.effect("declared dimensions are whole and positive", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* failingSeeds(IMAGES, (bytes: Uint8Array) =>
          Effect.gen(function* () {
            const image = yield* Encoded.fromBytes(bytes);
            const { width, height } = yield* Effect.fromOption(Encoded.dimensions(image));

            return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0;
          }),
        ),
        [],
      );
    }),
  );

  it.effect("a ThumbHash that decodes has a data URL and a finite aspect ratio", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* failingSeeds(HASHES, (bytes: Uint8Array) =>
          Effect.gen(function* () {
            yield* Effect.fromResult(ThumbHash.decode(bytes));
            yield* Effect.orDie(Effect.fromResult(ThumbHash.toDataUrl(bytes)));
            const ratio = yield* Effect.orDie(Effect.fromResult(ThumbHash.aspectRatio(bytes)));

            return Number.isFinite(ratio) && ratio > 0;
          }),
        ),
        [],
      );
    }),
  );

  it.effect("a colour that is read is finite, and reads back once printed", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* failingSeeds(COLORS, (bytes: Uint8Array) =>
          Effect.gen(function* () {
            const color = yield* Effect.fromResult(Color.parse(new TextDecoder().decode(bytes)));
            const printed = Color.format(color);
            const again = yield* Effect.orDie(Effect.fromResult(Color.parse(printed)));

            return color.coords.every(Number.isFinite) && Color.format(again) === printed;
          }),
        ),
        [],
      );
    }),
  );
});
