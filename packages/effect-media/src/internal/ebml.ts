// EBML, the binary markup that Matroska and WebM are written in (RFC 8794).
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { ascii } from "./bytes.ts";
import { scan } from "./scan.ts";

export interface Element {
  readonly id: number;
  /** Where the element's data starts and ends. */
  readonly start: number;
  readonly end: number;
  /** A live recording leaves its length out: it lasts until something else begins. */
  readonly isOpen: boolean;
}

/** The longest an element's ID and size can be. */
export const MAX_HEADER = 12;

// How many bytes a variable-length number takes, from its first; 0 when invalid.
const widthOf = (first: number): number => (first === 0 ? 0 : Math.clz32(first) - 23);

const bigEndian = (bytes: Uint8Array, start: number, end: number): number =>
  bytes.subarray(start, end).reduce((value, byte) => value * 256 + byte, 0);

/**
 * The header at `at`, with offsets from the start of `bytes`. The data may run
 * past the end of the buffer.
 */
export const header = (bytes: Uint8Array, at: number): Option.Option<Element> => {
  const idWidth = widthOf(bytes[at] ?? 0);
  const sizeAt = at + idWidth;
  const sizeWidth = widthOf(bytes[sizeAt] ?? 0);
  const start = sizeAt + sizeWidth;
  if (idWidth === 0 || idWidth > 4 || sizeWidth === 0 || start > bytes.length) {
    return Option.none();
  }
  // The size without the bit that marks its width, taken off first: with it, an
  // eight-byte size is more than a double can hold exactly.
  const high = (bytes[sizeAt] ?? 0) & (0xff >> sizeWidth);
  const size = high * 256 ** (sizeWidth - 1) + bigEndian(bytes, sizeAt + 1, start);
  const isOpen = size >= 2 ** (7 * sizeWidth) - 1;
  return Option.some({
    id: bigEndian(bytes, at, sizeAt),
    start,
    end: isOpen ? Number.POSITIVE_INFINITY : start + size,
    isOpen,
  });
};

/** The elements in `[start, end)`; the last is cut short where the range ends first. */
export const elements = (bytes: Uint8Array, start: number, end: number): ReadonlyArray<Element> => {
  const found: Array<Element> = [];
  scan<never>(start, (at) =>
    at >= end
      ? Option.none()
      : Option.match(header(bytes, at), {
          onNone: () => Option.none(),
          onSome: (element) => {
            const cut = { ...element, end: Math.min(element.end, end) };
            found.push(cut);
            return cut.end;
          },
        }),
  );
  return found;
};

export const child = (bytes: Uint8Array, parent: Element, id: number): Option.Option<Element> =>
  Array.findFirst(elements(bytes, parent.start, parent.end), (element) => element.id === id);

export const uint = (bytes: Uint8Array, element: Element): number =>
  bigEndian(bytes, element.start, element.end);

/** A signed whole number of up to 8 bytes. */
export const int = (bytes: Uint8Array, element: Element): number => {
  const range = 2 ** (8 * (element.end - element.start));
  const value = uint(bytes, element);
  return value >= range / 2 ? value - range : value;
};

export const float = (bytes: Uint8Array, element: Element): Option.Option<number> => {
  const width = element.end - element.start;
  const view = new DataView(bytes.buffer, bytes.byteOffset + element.start, width);
  return width === 4
    ? Option.some(view.getFloat32(0))
    : width === 8
      ? Option.some(view.getFloat64(0))
      : Option.none();
};

export const string = (bytes: Uint8Array, element: Element): string =>
  ascii(bytes, element.start, element.end - element.start).split("\0")[0] ?? "";
