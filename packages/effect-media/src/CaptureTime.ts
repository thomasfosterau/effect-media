/**
 * When a photo was taken, from whichever metadata says so: a file without
 * EXIF's `DateTimeOriginal` often records the time elsewhere.
 */
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Exif from "./Exif.ts";
import * as Xmp from "./Xmp.ts";

/**
 * Where a time came from. They do not all mean the same thing:
 *
 * - `DateTimeOriginal`: EXIF, when the shutter opened.
 * - `DateTimeDigitized`: EXIF, when the image was digitized. The same moment for
 *   a camera; for a scan, the day of the scan.
 * - `XmpDateTimeOriginal`: XMP's copy of the EXIF tag.
 * - `XmpDateCreated`: XMP `photoshop:DateCreated`, the date of what the image
 *   shows, which someone may have typed in.
 * - `XmpCreateDate`: XMP `xmp:CreateDate`, when the file was first made.
 * - `GpsTime`: EXIF, the last satellite fix. In UTC, not the camera's local time.
 */
export type Source =
  | "DateTimeOriginal"
  | "DateTimeDigitized"
  | "XmpDateTimeOriginal"
  | "XmpDateCreated"
  | "XmpCreateDate"
  | "GpsTime";

/**
 * A time and its source. A `local` from XMP can lack its seconds, or be a date
 * alone.
 */
export interface CaptureTime extends Exif.CaptureTime {
  readonly source: Source;
}

/** The metadata to look in, such as an image's EXIF and its sidecar's XMP. */
export interface Metadata {
  readonly exif: Option.Option<Exif.Exif>;
  readonly xmp: Option.Option<Xmp.Xmp>;
}

const XMP_DATE =
  /^(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?)(Z|[+-]\d{2}:\d{2})?$/;

const xmpTime = (xmp: Xmp.Xmp, namespace: string, name: string): Option.Option<Exif.CaptureTime> =>
  Array.head(Xmp.get(xmp, namespace, name)).pipe(
    Option.flatMap(({ text }) => Option.fromNullishOr(XMP_DATE.exec(text))),
    Option.map(([, local = "", offset]) => ({
      local,
      offset: Option.map(Option.fromUndefinedOr(offset), (output) =>
        output === "Z" ? "+00:00" : output,
      ),
    })),
  );

/**
 * The best capture time in the metadata, trying each {@link Source} in the order
 * listed there. A date that says only when the file last changed is never used.
 */
export const from = ({ exif, xmp }: Metadata): Option.Option<CaptureTime> => {
  const inExif =
    (source: Source, time: (self: Exif.Exif) => Option.Option<Exif.CaptureTime>) => () =>
      Option.map(Option.flatMap(exif, time), (found) => ({ ...found, source }));
  const inXmp = (source: Source, namespace: string, name: string) => () =>
    Option.map(
      Option.flatMap(xmp, (self) => xmpTime(self, namespace, name)),
      (found) => ({ ...found, source }),
    );
  return inExif("DateTimeOriginal", Exif.captureTime)().pipe(
    Option.orElse(inExif("DateTimeDigitized", Exif.digitizedTime)),
    Option.orElse(inXmp("XmpDateTimeOriginal", Xmp.Namespace.exif, "DateTimeOriginal")),
    Option.orElse(inXmp("XmpDateCreated", Xmp.Namespace.photoshop, "DateCreated")),
    Option.orElse(inXmp("XmpCreateDate", Xmp.Namespace.xmp, "CreateDate")),
    Option.orElse(inExif("GpsTime", Exif.gpsTime)),
  );
};

/** The best capture time in an image file's own EXIF and XMP. */
export const read = (bytes: Uint8Array): Option.Option<CaptureTime> =>
  from({ exif: Exif.read(bytes), xmp: Xmp.read(bytes) });
