// A JPEG's marker segments, up to its first scan.
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { be16 } from "./bytes.ts";
import { scan } from "./scan.ts";

export interface Segment {
  readonly marker: number;
  readonly start: number;
  readonly end: number;
}

// The marker segments before the start of scan, and where the scan starts.
export const jpegSegments = (
  bytes: Uint8Array,
): Option.Option<{ readonly segments: ReadonlyArray<Segment>; readonly scanAt: number }> => {
  const segments: Array<Segment> = [];
  return Option.map(
    scan(2, (at) => {
      if (at + 4 > bytes.length || bytes[at] !== 0xff) {
        return Option.none();
      }
      const marker = bytes[at + 1] ?? 0;
      if (marker === 0xff) {
        // A fill byte before the marker.
        return at + 1;
      }
      if (marker === 0xda) {
        return Option.some(at);
      }
      const end = at + 2 + be16(bytes, at + 2);
      segments.push({ marker, start: at, end });
      return marker === 0xd9 ? Option.none() : end;
    }),
    (scanAt) => ({ segments, scanAt }),
  );
};

// The entropy-coded data stuffs every 0xFF it holds, so the first EOI after the
// scan starts ends the primary image; anything after it is another image or a trailer.
export const primaryEnd = (bytes: Uint8Array, scanAt: number): number => {
  const eoi = bytes.findIndex(
    (byte, index) => index > scanAt && byte === 0xff && bytes[index + 1] === 0xd9,
  );
  return eoi === -1 ? bytes.length : eoi + 2;
};

// Start-of-frame markers, apart from DHT (C4), JPG (C8) and DAC (CC).
const isStartOfFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

export interface Frame {
  /** Says how the image is coded: 0xC0 to 0xC2 for the kinds every decoder reads. */
  readonly marker: number;
  readonly width: number;
  readonly height: number;
}

/** What a JPEG's start-of-frame segment declares. */
export const frame = (bytes: Uint8Array): Option.Option<Frame> =>
  Option.flatMap(jpegSegments(bytes), ({ segments }) =>
    Option.map(
      Array.findFirst(segments, (segment) => isStartOfFrame(segment.marker)),
      // Marker, length and sample precision, then the height and the width.
      ({ marker, start }) => ({
        marker,
        width: be16(bytes, start + 7),
        height: be16(bytes, start + 5),
      }),
    ),
  );
