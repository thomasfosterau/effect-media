import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Encoded from "../src/Encoded.ts";

const u32 = (count: number) => [
  (count >>> 24) & 0xff,
  (count >>> 16) & 0xff,
  (count >>> 8) & 0xff,
  count & 0xff,
];
const u16 = (count: number) => [(count >>> 8) & 0xff, count & 0xff];
const box = (type: string, ...payload: ReadonlyArray<ReadonlyArray<number>>) => {
  const body = payload.flat();
  return [...u32(8 + body.length), ...new TextEncoder().encode(type), ...body];
};

type Property = readonly ["irot" | "imir", number];

// An AVIF container with one 30×20 item, item 1, whose `ipma` entry links its
// `ispe` and then the given rotation and mirroring properties, in order.
const avif = (...transforms: ReadonlyArray<Property>) => {
  const properties = [
    box("ispe", u32(0), u32(30), u32(20)),
    ...transforms.map(([type, value]) => box(type, [value])),
  ];
  const associations = properties.map((_, index) => 0x80 | (index + 1));
  return new Uint8Array([
    ...box("ftyp", [...new TextEncoder().encode("avif")], u32(0)),
    ...box(
      "meta",
      u32(0),
      box("pitm", u32(0), u16(1)),
      box(
        "iprp",
        box("ipco", ...properties),
        box("ipma", u32(0), u32(2), u16(7), [0], u16(1), [associations.length], associations),
      ),
    ),
  ]);
};

const read = (bytes: Uint8Array) =>
  Effect.map(Encoded.fromBytes(bytes), (image) => ({
    size: Option.map(Encoded.dimensions(image), ({ width, height }) => `${width}x${height}`),
    displayed: Option.map(
      Encoded.displayedSize(image),
      ({ width, height }) => `${width}x${height}`,
    ),
    container: Encoded.containerOrientation(image),
    orientation: Encoded.orientation(image),
  }));

describe("Encoded", () => {
  it.effect("reads an AVIF's rotation and mirroring as an EXIF orientation", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<readonly [ReadonlyArray<Property>, number, string]> = [
        [[], 1, "30x20"],
        [[["irot", 0]], 1, "30x20"],
        [[["irot", 1]], 8, "20x30"],
        [[["irot", 2]], 3, "30x20"],
        [[["irot", 3]], 6, "20x30"],
        [[["imir", 0]], 4, "30x20"],
        [[["imir", 1]], 2, "30x20"],
        [
          [
            ["irot", 3],
            ["imir", 1],
          ],
          5,
          "20x30",
        ],
        [
          [
            ["irot", 3],
            ["imir", 0],
          ],
          7,
          "20x30",
        ],
        [
          [
            ["irot", 1],
            ["imir", 0],
          ],
          5,
          "20x30",
        ],
      ];
      yield* Effect.forEach(
        cases,
        ([transforms, container, size]) =>
          Effect.map(read(avif(...transforms)), (actual) =>
            assert.deepStrictEqual(
              actual,
              { size: Option.some(size), displayed: Option.some(size), container, orientation: 1 },
              transforms.map(([type, value]) => `${type} ${value}`).join(", "),
            ),
          ),
        { concurrency: 1 },
      );
    }),
  );
});
