import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { deflateSync } from "node:zlib";
import { inflate } from "../src/internal/inflate.ts";

const inputs: ReadonlyArray<readonly [string, Uint8Array]> = [
  ["empty", new Uint8Array()],
  ["repetitive", new Uint8Array(100_000).fill(7)],
  [
    "varied",
    Uint8Array.from({ length: 50_000 }, (_, index) => (index * index * 31 + (index >> 5)) & 0xff),
  ],
  ["text", new TextEncoder().encode("the quick brown fox jumps over the lazy dog. ".repeat(200))],
];

describe("inflate", () => {
  it.each(inputs)("reads what zlib writes: %s", (_, data) => {
    // Level 0 stores blocks, strategy 4 uses the fixed codes, and the rest build their own.
    [{ level: 0 }, { level: 1 }, { level: 9 }, { strategy: 4 }].forEach((options, index) => {
      const out = inflate(new Uint8Array(deflateSync(data, options)), data.length);
      assert.isTrue(
        Option.exists(out, (bytes) => Buffer.compare(bytes, data) === 0),
        `option ${index}`,
      );
    });
  });

  it("stops at its limit and at malformed or cut-off data", () => {
    const data = new Uint8Array(100_000).fill(7);
    const compressed = new Uint8Array(deflateSync(data));
    assert.isTrue(Option.isNone(inflate(compressed, data.length - 1)));
    assert.isTrue(Option.isNone(inflate(compressed.subarray(0, 20), data.length)));
    assert.isTrue(Option.isNone(inflate(Uint8Array.of(0x78, 0x9c, 0x07), 100)));
    assert.isTrue(Option.isNone(inflate(Uint8Array.of(1, 2, 3), 100)));
  });
});
