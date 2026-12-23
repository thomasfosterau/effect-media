// The boxes of the ISO base media file format, which HEIF, AVIF, JPEG XL, MP4
// and Canon's CR3 share.
import * as Option from "effect/Option";
import { ascii, be32, be64 } from "./bytes.ts";
import { scan } from "./scan.ts";

export interface Box {
  readonly type: string;
  /** Where the box's header starts. */
  readonly at: number;
  /** Where the box's payload starts and ends. */
  readonly start: number;
  readonly end: number;
}

// The ISO base media file format boxes in `[start, end)` (ISO/IEC 14496-12, 4.2).
export const boxes = (bytes: Uint8Array, start: number, end: number): ReadonlyArray<Box> => {
  const found: Array<Box> = [];
  scan(start, (at) => {
    if (at + 8 > end) {
      return Option.none();
    }
    const size = be32(bytes, at);
    const header = size === 1 ? 16 : 8;
    const total = size === 0 ? end - at : size === 1 ? be64(bytes, at + 8) : size;
    if (total < header || at + total > end) {
      return Option.none();
    }
    found.push({ type: ascii(bytes, at + 4, 4), at, start: at + header, end: at + total });
    return at + total;
  });
  return found;
};

export const findBox = (
  bytes: Uint8Array,
  start: number,
  end: number,
  type: string,
): Option.Option<Box> =>
  Option.fromUndefinedOr(boxes(bytes, start, end).find((box) => box.type === type));
