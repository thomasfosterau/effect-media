// An image's pixel size, read from its container header without decoding it,
// so that a decompression bomb can be refused before any pixels are allocated.
import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as MediaType from "../MediaType.ts";
import { ascii, be16, be32, le16, le32 } from "./bytes.ts";
import { boxes, findBox, jpegSegments, webpChunks } from "./containers.ts";

export interface Dimensions {
  readonly width: number;
  readonly height: number;
}

const positive = (width: number, height: number): Option.Option<Dimensions> =>
  width > 0 && height > 0 ? Option.some({ width, height }) : Option.none();

// IHDR is the first chunk: width and height are its first two fields.
const png = (bytes: Uint8Array): Option.Option<Dimensions> =>
  ascii(bytes, 12, 4) === "IHDR" ? positive(be32(bytes, 16), be32(bytes, 20)) : Option.none();

// The logical screen; every frame lies within it.
const gif = (bytes: Uint8Array): Option.Option<Dimensions> =>
  positive(le16(bytes, 6), le16(bytes, 8));

// Start-of-frame markers, apart from DHT (C4), JPG (C8) and DAC (CC).
const isStartOfFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

const jpeg = (bytes: Uint8Array): Option.Option<Dimensions> =>
  Option.flatMap(jpegSegments(bytes), ({ segments }) =>
    Option.flatMap(
      Array.findFirst(segments, (segment) => isStartOfFrame(segment.marker)),
      // Marker, length and sample precision, then the height and the width.
      ({ start }) => positive(be16(bytes, start + 7), be16(bytes, start + 5)),
    ),
  );

const webp = (bytes: Uint8Array): Option.Option<Dimensions> =>
  Option.flatMap(Array.head(webpChunks(bytes)), ({ type, data }) =>
    Match.value(type).pipe(
      // 24-bit canvas width and height, each minus one.
      Match.when("VP8X", () =>
        positive((le32(data, 4) & 0xff_ffff) + 1, ((le32(data, 6) >>> 8) & 0xff_ffff) + 1),
      ),
      // A signature byte, then 14-bit width and height, each minus one.
      Match.when("VP8L", () => {
        const bits = le32(data, 1);
        return data[0] === 0x2f
          ? positive((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
          : Option.none();
      }),
      // The key frame's start code, then 14-bit width and height.
      Match.when("VP8 ", () =>
        data[3] === 0x9d && data[4] === 0x01 && data[5] === 0x2a
          ? positive(le16(data, 6) & 0x3fff, le16(data, 8) & 0x3fff)
          : Option.none(),
      ),
      Match.orElse(() => Option.none()),
    ),
  );

// HEIF and AVIF give each image item an `ispe` property (ISO/IEC 23008-12, 6.5.3).
// The largest one bounds the primary image, including a grid of tiles.
const heif = (bytes: Uint8Array): Option.Option<Dimensions> =>
  Option.flatMap(findBox(bytes, 0, bytes.length, "meta"), (meta) =>
    Option.flatMap(findBox(bytes, meta.start + 4, meta.end, "iprp"), (iprp) =>
      Option.flatMap(findBox(bytes, iprp.start, iprp.end, "ipco"), (ipco) =>
        Array.reduce(
          boxes(bytes, ipco.start, ipco.end).filter((box) => box.type === "ispe"),
          Option.none<Dimensions>(),
          (largest, ispe) =>
            Option.match(positive(be32(bytes, ispe.start + 4), be32(bytes, ispe.start + 8)), {
              onNone: () => largest,
              onSome: (found) =>
                Option.isSome(largest) &&
                largest.value.width * largest.value.height >= found.width * found.height
                  ? largest
                  : Option.some(found),
            }),
        ),
      ),
    ),
  );

type Readers = {
  readonly [F in MediaType.ImageFormat]?: (bytes: Uint8Array) => Option.Option<Dimensions>;
};

const readers: Readers = { avif: heif, gif, heif, jpeg, png, webp };

/** Whether {@link read} knows where this format keeps its size. */
export const readable = (format: MediaType.ImageFormat): boolean => readers[format] !== undefined;

/** The size an image's header declares, for the formats {@link readable} lists. */
export const read = (bytes: Uint8Array, format: MediaType.ImageFormat): Option.Option<Dimensions> =>
  Option.flatMap(Option.fromUndefinedOr(readers[format]), (reader) => reader(bytes));
