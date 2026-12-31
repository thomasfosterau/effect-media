/**
 * An `ImageBackend` on sharp (libvips). Each primitive runs as its own sharp
 * pipeline over raw pixels, because sharp reorders the operations of a single
 * pipeline and the core plan depends on their order.
 */
import * as Color from "@thomasfosterau/effect-media/Color";
import * as Encoded from "@thomasfosterau/effect-media/Encoded";
import * as Image from "@thomasfosterau/effect-media/Image";
import {
  ImageBackend,
  quality,
  effortOn,
  encodeWith,
  toSrgb,
  tryApply,
  tryDecode,
  unsupported,
  type DecodeOptions,
  type EncodeOptions,
  type Encoders,
  type EncoderSettings,
  type ThumbnailSize,
} from "@thomasfosterau/effect-media/ImageBackend";
import * as Limits from "@thomasfosterau/effect-media/Limits";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as MediaType from "@thomasfosterau/effect-media/MediaType";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import { Operation } from "@thomasfosterau/effect-media/Transform";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import sharp, { type Color as SharpColor, type OutputInfo, type Sharp } from "sharp";

export type { ThumbnailSize } from "@thomasfosterau/effect-media/ImageBackend";

const name = "sharp";

const decodable: ReadonlyArray<MediaType.ImageFormat> = [
  "avif",
  "gif",
  // Only where libvips was built with an HEVC decoder; `tryRead` tells.
  "heif",
  "jpeg",
  "png",
  "svg",
  "tiff",
  "webp",
];

type Output = { readonly data: Buffer; readonly info: OutputInfo };

// Every pipeline ends in `ensureAlpha` or starts from RGBA, so anything but four channels is a mismatch.
const toRaster = ({ data, info }: Output): Option.Option<Raster.RasterImage> =>
  info.channels === 4
    ? Result.getSuccess(
        Raster.make(
          info.width,
          info.height,
          new Uint8Array(data.buffer, data.byteOffset, data.length),
          name,
        ),
      )
    : Option.none();

const fromRaw = (
  operation: Operation,
  pipeline: Sharp,
): Effect.Effect<Raster.RasterImage, MediaError.TransformError> =>
  tryApply(name, operation, () =>
    pipeline.raw({ depth: "uchar" }).toBuffer({ resolveWithObject: true }),
  ).pipe(
    Effect.flatMap((output) =>
      Effect.fromOption(toRaster(output)).pipe(
        Effect.mapError(
          () =>
            new MediaError.TransformError({
              backend: name,
              operation: operation._tag,
              reason: `libvips returned ${output.info.channels} channels, not RGBA`,
            }),
        ),
      ),
    ),
  );

const toSharp = (image: Raster.RasterImage): Sharp =>
  sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } });

const background = (color: Color.Color): SharpColor => {
  const [result, group, second, first] = Color.toRgba8(color);
  return { r: result, g: group, b: second, alpha: first / 255 };
};

// libheif's error for a codec it was built without: an HEIC, usually, since
// sharp's own binaries hold only an AV1 decoder.
const MISSING_CODEC = /not been built in|unsupported codec/i;

// Reads with sharp, telling a format this libvips lacks from a broken file.
const tryRead = <A>(
  image: Encoded.EncodedImage,
  run: () => PromiseLike<A>,
): Effect.Effect<A, MediaError.DecodeError | MediaError.UnsupportedFormat> =>
  tryDecode(name, image, run).pipe(
    Effect.mapError((error) =>
      image.mediaType === MediaType.imageFormatMediaType.heif && MISSING_CODEC.test(error.reason)
        ? unsupported(name, image.mediaType, "decode")
        : error,
    ),
  );

const readable = (image: Encoded.EncodedImage) =>
  Effect.gen(function* () {
    const format = MediaType.toImageFormat(image.mediaType).pipe(
      Option.filter((field) => Array.contains(decodable, field)),
    );
    if (Option.isNone(format)) {
      return yield* unsupported(name, image.mediaType, "decode");
    }
    // Shrink-on-load reduces what is decoded, not what the header claims, so
    // every path checks the declared size first.
    const metadata = yield* tryRead(image, () =>
      sharp(image.bytes, { limitInputPixels: false }).metadata(),
    );
    yield* Limits.ensurePixels(
      { width: metadata.width ?? 0, height: metadata.height ?? 0 },
      { backend: name, mediaType: image.mediaType },
    );
    const { maxPixels } = yield* Limits.Limits;

    return maxPixels;
  });

const toRgba = (pipeline: Sharp) =>
  pipeline.toColourspace("srgb").ensureAlpha().raw({ depth: "uchar" }).toBuffer({
    resolveWithObject: true,
  });

const rasterOf = (image: Encoded.EncodedImage, decoded: Output) =>
  Effect.fromOption(toRaster(decoded)).pipe(
    Effect.mapError(
      () =>
        new MediaError.DecodeError({
          backend: name,
          mediaType: image.mediaType,
          reason: `libvips returned ${decoded.info.channels} channels, not RGBA`,
        }),
    ),
    // libvips applies ICC profiles, but ignores colour codes.
    Effect.flatMap((raster) => toSrgb(name, image, raster, { icc: "converted" })),
  );

const decode = (image: Encoded.EncodedImage) =>
  Effect.gen(function* () {
    const maxPixels = yield* readable(image);
    // No `.rotate()`: pixels come back as stored, and `Transform.autoOrient` turns them.
    const decoded = yield* tryRead(image, () =>
      toRgba(sharp(image.bytes, { failOn: "error", limitInputPixels: maxPixels })),
    );
    return yield* rasterOf(image, decoded);
  });

const bytesOf = async (pipeline: Sharp): Promise<Uint8Array> => {
  const bytes = await pipeline.toBuffer();
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
};

const settings: EncoderSettings = {
  avif: ["effort", "chromaSubsampling"],
  jpeg: ["progressive", "chromaSubsampling"],
  webp: ["effort"],
};

const encoders: Encoders<Raster.RasterImage> = {
  avif: (image, options) =>
    bytesOf(
      toSharp(image).avif({
        quality: quality(options),
        lossless: options.lossless ?? false,
        effort: effortOn(options, { fastest: 0, slowest: 9, standard: 4 }),
        chromaSubsampling: options.chromaSubsampling ?? "4:4:4",
      }),
    ),
  gif: (image) => bytesOf(toSharp(image).gif()),
  jpeg: (image, options) =>
    bytesOf(
      toSharp(image).jpeg({
        quality: quality(options),
        progressive: options.progressive ?? false,
        chromaSubsampling: options.chromaSubsampling ?? "4:2:0",
      }),
    ),
  png: (image) => bytesOf(toSharp(image).png()),
  tiff: (image, options) => bytesOf(toSharp(image).tiff({ quality: quality(options) })),
  webp: (image, options) =>
    bytesOf(
      toSharp(image).webp({
        quality: quality(options),
        lossless: options.lossless ?? false,
        effort: effortOn(options, { fastest: 0, slowest: 6, standard: 4 }),
      }),
    ),
};

const encode = (image: Raster.RasterImage, options: EncodeOptions) =>
  encodeWith(name, encoders, image, options, settings);

const apply = (
  image: Raster.RasterImage,
  operation: Operation,
): Effect.Effect<Raster.RasterImage, MediaError.TransformError> => {
  const run = (pipeline: Sharp) => fromRaw(operation, pipeline);
  return Operation.match(operation, {
    Resample: ({ width, height, kernel }) =>
      // libvips samples nearest neighbour differently; the core one keeps every backend identical.
      kernel === "nearest"
        ? // The plan only asks for valid sizes, so a failure here is a defect.
          Effect.orDie(Effect.fromResult(Raster.resizeNearest(image, width, height)))
        : run(toSharp(image).resize(width, height, { fit: "fill", kernel })),
    Crop: ({ rect }) =>
      run(
        toSharp(image).extract({
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
        }),
      ),
    Rotate: ({ degrees }) => run(toSharp(image).rotate(degrees)),
    Flip: ({ axis }) => run(axis === "horizontal" ? toSharp(image).flop() : toSharp(image).flip()),
    Pad: (pad) =>
      run(
        toSharp(image).extend({
          top: pad.top,
          right: pad.right,
          bottom: pad.bottom,
          left: pad.left,
          background: background(pad.background),
        }),
      ),
  });
};

// libvips shrinks while it decodes (a JPEG through DCT scaling, for one).
const shrink = (image: Encoded.EncodedImage, size: ThumbnailSize, options: EncodeOptions) =>
  Effect.gen(function* () {
    const maxPixels = yield* readable(image);
    const decoded = yield* tryRead(image, () =>
      toRgba(
        sharp(image.bytes, { failOn: "error", limitInputPixels: maxPixels })
          .rotate()
          .resize(size.width, size.height, { fit: "inside", withoutEnlargement: true }),
      ),
    );
    return yield* encode(yield* rasterOf(image, decoded), options);
  });

const backend: ImageBackend["Service"] = { name, decode, encode, apply, thumbnail: shrink };

/**
 * The sharp backend. sharp loads its native addon when this module is imported.
 * HEIC decodes only with a libvips that has an HEVC decoder, which sharp's
 * prebuilt binaries leave out: install libvips with libheif and libde265 and
 * build sharp against it. Otherwise it fails with `UnsupportedFormat`.
 */
export const layer: Layer.Layer<ImageBackend> = Layer.succeed(ImageBackend, backend);

/** `Image.thumbnail` on this backend, for a caller with no `ImageBackend` in its context. */
export const thumbnail = (
  bytes: Uint8Array,
  size: ThumbnailSize,
  options: EncodeOptions,
  decodeOptions?: DecodeOptions,
): Effect.Effect<Encoded.EncodedImage, Image.ImageError> =>
  Image.thumbnail(bytes, size, options, decodeOptions).pipe(
    Effect.provideService(ImageBackend, backend),
  );
