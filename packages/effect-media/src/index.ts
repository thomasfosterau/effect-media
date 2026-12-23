/** Reading ranges of bytes, from memory or from anything larger. */
export * as ByteSource from "./ByteSource.ts";

/** When a photo was taken, from EXIF, XMP or GPS, and which of them said so. */
export * as CaptureTime from "./CaptureTime.ts";

/** Colours tagged with their colour space, with conversions and CSS parsing. */
export * as Color from "./Color.ts";

/** Encoded images: file bytes and their media type. */
export * as Encoded from "./Encoded.ts";

/** EXIF metadata: camera, capture time, location and orientation. */
export * as Exif from "./Exif.ts";

/** Two-dimensional points, sizes, rectangles and affine transforms. */
export * as Geometry from "./Geometry.ts";

/** Decode, transform and encode images with the provided backend. */
export * as Image from "./Image.ts";

/** The service an image engine provides. */
export * as ImageBackend from "./ImageBackend.ts";

/** Pixel limits that guard against decompression bombs. */
export * as Limits from "./Limits.ts";

/** The typed errors every backend reports. */
export * as MediaError from "./MediaError.ts";

/** Media types, file-extension lookup and content sniffing. */
export * as MediaType from "./MediaType.ts";

/** Decoded pixel buffers and portable pixel operations. */
export * as Raster from "./Raster.ts";

/** ThumbHash image placeholders: about 25 bytes for a blurred preview. */
export * as ThumbHash from "./ThumbHash.ts";

/** Image transforms as data, and planning them into primitives. */
export * as Transform from "./Transform.ts";

/** Video files: duration, tracks, capture time and location, and removing the location. */
export * as Video from "./Video.ts";

/** XMP metadata: ratings, keywords, titles and descriptions, from images and sidecar files. */
export * as Xmp from "./Xmp.ts";
