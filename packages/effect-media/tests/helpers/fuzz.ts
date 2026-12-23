/**
 * Mutation fuzzing: runs a check on seeded mutations of valid bytes. The same
 * seed always gives the same bytes, so a failure replays.
 */
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

type Samples = Array.NonEmptyReadonlyArray<Uint8Array>;

/** A draw below `below`, from a seeded Lehmer generator. */
type Draw = (below: number) => number;

const drawFrom = (seed: number): Draw => {
  let state = (seed % 2147483646) + 1;
  return (below) => {
    state = (state * 48271) % 2147483647;
    return state % Math.max(1, below);
  };
};

const pick = <A>(values: Array.NonEmptyReadonlyArray<A>, draw: Draw): A =>
  values[draw(values.length)] ?? values[0];

const concat = (...parts: ReadonlyArray<Uint8Array>): Uint8Array =>
  Uint8Array.from(Array.flatMap(parts, (part) => Array.fromIterable(part)));

/** Values that lengths, counts and offsets go wrong at. */
const EDGES = [0x00, 0x01, 0x7f, 0x80, 0xff] as const;

/** One edit of `bytes` between `from` and `to`, taking spliced bytes from `other`. */
type Edit = (
  bytes: Uint8Array,
  from: number,
  to: number,
  other: Uint8Array,
  draw: Draw,
) => Uint8Array;

const EDITS: Array.NonEmptyReadonlyArray<Edit> = [
  // Delete, truncate, repeat.
  (bytes, from, to) => concat(bytes.subarray(0, from), bytes.subarray(to)),
  (bytes, from) => bytes.subarray(0, from),
  (bytes, from, to) => concat(bytes.subarray(0, to), bytes.subarray(from)),
  // Overwrite one byte, with an edge value or any.
  (bytes, from, _to, _other, draw) => {
    const value = pick([...EDGES, draw(256)], draw);
    return bytes.map((byte, index) => (index === from ? value : byte));
  },
  // Overwrite four bytes, the size of most lengths and offsets.
  (bytes, from, _to, _other, draw) =>
    concat(
      bytes.subarray(0, from),
      Uint8Array.from(Array.makeBy(4, () => pick(EDGES, draw))),
      bytes.subarray(from + 4),
    ),
  // Replace a slice with one from another sample.
  (bytes, from, to, other, draw) => {
    const at = draw(other.length);
    return concat(bytes.subarray(0, from), other.subarray(at, at + draw(64)), bytes.subarray(to));
  },
];

/** `seed`'s input: one of `samples` with one to five edits. */
const mutate = (samples: Samples, seed: number): Uint8Array => {
  const draw = drawFrom(seed);
  return Array.reduce(Array.range(0, draw(5)), pick(samples, draw), (bytes) => {
    const from = draw(bytes.length + 1);
    const to = Math.min(bytes.length, from + 1 + draw(64));
    return pick(EDITS, draw)(bytes, from, to, pick(samples, draw), draw);
  });
};

/** Inputs per check; set `FUZZ_RUNS` for a longer run. */
const fuzzRuns = Config.Int("FUZZ_RUNS").pipe(Config.withDefault(400));

/** Far above what an input of a few kilobytes take, far below exponential time. */
const SLOW_MS = 3000;

/**
 * The seeds of the mutations of `samples` that `check` returns `false` for or
 * takes too long on. A typed failure is a right answer to broken input; a
 * defect fails the test by itself.
 */
export const failingSeeds = <E>(
  samples: Samples,
  check: (bytes: Uint8Array) => Effect.Effect<boolean, E>,
) =>
  Effect.gen(function* () {
    const seeds = Array.range(1, yield* fuzzRuns);
    return yield* Effect.filter(seeds, (seed) =>
      Effect.suspend(() => {
        const start = performance.now();
        return Effect.orElseSucceed(check(mutate(samples, seed)), () => true).pipe(
          Effect.map((ok) => !ok || performance.now() - start > SLOW_MS),
        );
      }),
    );
  });
