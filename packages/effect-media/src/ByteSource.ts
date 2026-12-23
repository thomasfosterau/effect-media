/**
 * Something to read ranges of bytes from: a file on disk, a blob, or an object
 * store that answers range requests. A video is often too large to hold in
 * memory, and what describes it can sit at either end.
 */
import * as Effect from "effect/Effect";

/** A source of bytes, whose reads can fail with `E`. */
export interface ByteSource<E = never, R = never> {
  /** The length of the whole, in bytes. */
  readonly size: number;
  /** The `length` bytes from `offset`; fewer only where the source ends first. */
  readonly read: (offset: number, length: number) => Effect.Effect<Uint8Array, E, R>;
}

/** A source over bytes already in memory. */
export const fromBytes = (bytes: Uint8Array): ByteSource => ({
  size: bytes.length,
  read: (offset, length) => Effect.succeed(bytes.subarray(offset, offset + length)),
});
