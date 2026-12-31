/**
 * Encoded images: the bytes of a file together with their media type.
 */
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Exif from "./Exif.ts";
import * as Geometry from "./Geometry.ts";
import * as Dimensions from "./internal/dimensions.ts";
import * as Frames from "./internal/frames.ts";
import * as Raw from "./internal/raw.ts";
import { UnsupportedFormat } from "./MediaError.ts";
import * as MediaType from "./MediaType.ts";

/** The bytes of an encoded image, such as a JPEG file, and its media type. */
export class EncodedImage extends Data.Class<{
  readonly bytes: Uint8Array;
  readonly mediaType: MediaType.MediaType;
}> {}

/**
 * Wraps encoded bytes, identifying the format from their content. Fails with
 * `UnsupportedFormat` when the bytes are not a known image format.
 */
export const fromBytes = (bytes: Uint8Array): Effect.Effect<EncodedImage, UnsupportedFormat> =>
  MediaType.sniff(bytes).pipe(
    Option.filter((mediaType) => MediaType.kind(mediaType) === "image"),
    Option.match({
      onNone: () => Effect.fail(new UnsupportedFormat({ backend: "core", direction: "decode" })),
      onSome: (mediaType) => Effect.succeed(new EncodedImage({ bytes, mediaType })),
    }),
  );

/** The image format of an encoded image, if the library knows it by name. */
export const format = (self: EncodedImage): Option.Option<MediaType.ImageFormat> =>
  MediaType.toImageFormat(self.mediaType);

const isCr3 = (self: EncodedImage): boolean => self.mediaType === MediaType.rawMediaType.cr3;

const isRaw = (self: EncodedImage): boolean =>
  Record.values(MediaType.rawMediaType).some((mediaType) => mediaType === self.mediaType);

const isHeif = (self: EncodedImage): boolean =>
  Option.exists(format(self), (field) => field === "avif" || field === "heif");

/**
 * The pixel size an image's header declares, read without decoding it: the
 * size every backend decodes it to. `None` for formats whose size this library
 * does not read (BMP, JPEG XL, SVG, TIFF) and for headers it cannot make sense
 * of. AVIF and HEIF give the largest image item, which for a tiled image is the
 * whole picture, turned by the primary image's container rotation, which
 * backends apply when decoding. Use {@link displayedSize} for the size shown upright.
 */
export const dimensions = (self: EncodedImage): Option.Option<Geometry.Size> =>
  Option.flatMap(format(self), (field) =>
    Option.map(Dimensions.read(self.bytes, field), ({ width, height }) =>
      Geometry.size(width, height),
    ),
  );

/**
 * How many frames an image holds, read without decoding it: more than 1 for an
 * animated GIF, WebP, PNG or AVIF, or a HEIF sequence. 1 for a still image, and
 * for formats whose frames this library does not count (JPEG XL).
 */
export const frameCount = (self: EncodedImage): number =>
  Option.match(format(self), {
    onNone: () => 1,
    onSome: (field) => Frames.count(self.bytes, field),
  });

/**
 * The EXIF orientation that turns the decoded pixels upright, which
 * `Transform.autoOrient` applies. 1 for AVIF and HEIF, whose backends apply the
 * container's rotation and mirroring when decoding, and for files without one.
 */
export const orientation = (self: EncodedImage): Exif.Orientation =>
  isHeif(self)
    ? 1
    : Option.getOrElse(
        Option.flatMap(
          isCr3(self)
            ? Option.flatMap(Raw.cr3Metadata(self.bytes), Exif.fromTiff)
            : Exif.read(self.bytes),
          Exif.orientation,
        ),
        (): Exif.Orientation => 1,
      );

/**
 * The rotation and mirroring an AVIF or HEIF container records for its primary
 * image (`irot`, `imir`), as the EXIF orientation that does the same. 1 for
 * other formats. Backends whose decoder ignores the container apply it.
 */
export const containerOrientation = (self: EncodedImage): Exif.Orientation =>
  isHeif(self) ? Dimensions.containerOrientation(self.bytes) : 1;

/**
 * The size an image is shown at once turned upright, read without decoding it:
 * {@link dimensions} with its sides swapped when the EXIF {@link orientation}
 * turns it a quarter turn. `None` where {@link dimensions} is.
 */
export const displayedSize = (self: EncodedImage): Option.Option<Geometry.Size> =>
  Option.map(dimensions(self), (size) =>
    orientation(self) >= 5 ? Geometry.size(size.height, size.width) : size,
  );

/**
 * The largest JPEG preview inside a camera RAW file (CR2, CR3, DNG, NEF, ARW),
 * found without developing the sensor data; it shares memory with the file.
 * Many cameras store one at full size. `None` for other formats, and for a RAW
 * file without a preview.
 *
 * Cameras often leave the preview's own orientation out, so turn it upright
 * with the {@link orientation} of the RAW file.
 */
export const embeddedPreview = (self: EncodedImage): Option.Option<EncodedImage> =>
  isRaw(self)
    ? Option.map(
        Raw.preview(self.bytes),
        (bytes) => new EncodedImage({ bytes, mediaType: MediaType.imageFormatMediaType.jpeg }),
      )
    : Option.none();
