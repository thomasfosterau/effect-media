/**
 * An `ImageBackend` on Cloudflare Images, through a Worker's Images binding.
 * Cloudflare decodes, resamples and encodes; crops, turns, flips and padding
 * run in the core, which does them exactly and without a billed transformation.
 */
import * as Encoded from "@thomasfosterau/effect-media/Encoded";
import * as Exif from "@thomasfosterau/effect-media/Exif";
import * as Image from "@thomasfosterau/effect-media/Image";
import {
  ImageBackend,
  checkDeclaredSize,
  encodeWith,
  quality,
  tryApply,
  tryDecode,
  unsupported,
  type DecodeOptions,
  type EncodeOptions,
  type Encoders,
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
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Png from "./internal/png.ts";

export type { ThumbnailSize } from "@thomasfosterau/effect-media/ImageBackend";

const name = "cloudflare-images";

/** The output formats this backend asks the binding for. */
export type OutputFormat =
  | "image/avif"
  | "image/gif"
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "rgba";

/** The transformations this backend asks the binding for. */
export interface TransformOptions {
  readonly width?: number;
  readonly height?: number;
  readonly fit?: "scale-down" | "squeeze";
}

/** A transformation in progress, as the binding's `input` returns it. */
export interface ImageTransformer {
  transform(options: TransformOptions): ImageTransformer;
  output(options: {
    readonly format: OutputFormat;
    readonly quality?: number;
    /** Whether to keep every frame of an animated input, which Cloudflare does unless told not to. */
    readonly anim?: boolean;
  }): Promise<{ image(): ReadableStream<Uint8Array>; contentType(): string }>;
}

/**
 * The part of a Worker's Images binding (`env.IMAGES`, the `ImagesBinding` of
 * `@cloudflare/workers-types`) this backend uses. Declared here so the package
 * needs no Workers types; the binding itself satisfies it.
 */
export interface ImagesBinding {
  info(
    stream: ReadableStream<Uint8Array>,
  ): Promise<{ readonly format: string; readonly width?: number; readonly height?: number }>;
  input(stream: ReadableStream<Uint8Array>): ImageTransformer;
}

// What Cloudflare Images reads, of the formats the core identifies. SVG is left
// out: it has no stored pixel size to decode to.
const decodable: ReadonlyArray<MediaType.ImageFormat> = [
  "avif",
  "gif",
  "heif",
  "jpeg",
  "png",
  "webp",
];

// Cloudflare turns images upright as it reads them, but a backend must return
// pixels as stored: the core reads the EXIF orientation and applies it with
// `AutoOrient`. Recording orientation 1 makes Cloudflare leave the pixels alone.
const asStored = (image: Encoded.EncodedImage): Effect.Effect<Uint8Array, MediaError.DecodeError> =>
  Option.match(
    Option.filter(
      Option.flatMap(Exif.read(image.bytes), (exif) =>
        Option.map(Exif.orientation(exif), (orientation) => ({ exif, orientation })),
      ),
      ({ orientation }) => orientation !== 1,
    ),
    {
      onNone: () => Effect.succeed(image.bytes),
      onSome: ({ exif }) =>
        Effect.fromResult(Exif.write(image.bytes, Exif.withOrientation(exif, 1))).pipe(
          Effect.mapError(
            (cause) =>
              new MediaError.DecodeError({
                backend: name,
                mediaType: image.mediaType,
                reason: "could not reset the EXIF orientation",
                cause,
              }),
          ),
        ),
    },
  );

const rgbaOf = async (transformer: ImageTransformer): Promise<Uint8Array> =>
  Png.collect((await transformer.output({ format: "rgba", anim: false })).image());

const rasterError =
  (image: Encoded.EncodedImage, width: number, height: number) => (data: Uint8Array) =>
    Effect.fromResult(Raster.make(width, height, data, name)).pipe(
      Effect.mapError(
        () =>
          new MediaError.DecodeError({
            backend: name,
            mediaType: image.mediaType,
            reason: `Cloudflare returned ${data.length} bytes, not ${width}×${height} RGBA`,
          }),
      ),
    );

const decodeWith =
  (binding: ImagesBinding) =>
  (
    image: Encoded.EncodedImage,
  ): Effect.Effect<
    Raster.RasterImage,
    MediaError.DecodeError | MediaError.UnsupportedFormat | MediaError.ResourceLimitExceeded
  > =>
    Effect.gen(function* () {
      const readable = Option.exists(MediaType.toImageFormat(image.mediaType), (format) =>
        Array.contains(decodable, format),
      );
      if (!readable) {
        return yield* unsupported(name, image.mediaType, "decode");
      }
      yield* checkDeclaredSize(name, image);
      const bytes = yield* asStored(image);
      const info = yield* tryDecode(name, image, () => binding.info(Png.streamOf(bytes)));
      if (info.width === undefined || info.height === undefined) {
        return yield* new MediaError.DecodeError({
          backend: name,
          mediaType: image.mediaType,
          reason: `Cloudflare gave no size for ${info.format}`,
        });
      }
      const { width, height } = info;
      yield* Limits.ensurePixels({ width, height }, { backend: name, mediaType: image.mediaType });
      const data = yield* tryDecode(name, image, () => rgbaOf(binding.input(Png.streamOf(bytes))));
      return yield* rasterError(image, width, height)(data);
    });

const pngOf = (image: Raster.RasterImage): Promise<Uint8Array> =>
  Png.encode(image.width, image.height, image.data);

// Cloudflare reads only encoded images, so pixels go to it as PNG.
const viaCloudflare =
  (binding: ImagesBinding, format: Exclude<OutputFormat, "rgba">) =>
  async (image: Raster.RasterImage, options: EncodeOptions): Promise<Uint8Array> => {
    const output = await binding.input(Png.streamOf(await pngOf(image))).output({
      format,
      // Cloudflare encodes WebP losslessly at quality 100.
      quality: options.lossless === true && format === "image/webp" ? 100 : quality(options),
    });
    return Png.collect(output.image());
  };

const encodeFor = (binding: ImagesBinding) => {
  const encoders: Encoders<Raster.RasterImage> = {
    avif: viaCloudflare(binding, "image/avif"),
    gif: viaCloudflare(binding, "image/gif"),
    jpeg: viaCloudflare(binding, "image/jpeg"),
    // A PNG of the pixels needs no transformation at all.
    png: pngOf,
    webp: viaCloudflare(binding, "image/webp"),
  };
  return (image: Raster.RasterImage, options: EncodeOptions) =>
    options.lossless === true && options.format === "avif"
      ? Effect.fail(
          new MediaError.EncodeError({
            backend: name,
            mediaType: MediaType.imageFormatMediaType.avif,
            reason: "Cloudflare Images cannot encode AVIF losslessly",
          }),
        )
      : encodeWith(name, encoders, image, options);
};

// The core's operations cannot fail on the sizes a plan asks for, so a failure is a defect.
const exact = (result: Result.Result<Raster.RasterImage, MediaError.InvalidDimensions>) =>
  Effect.orDie(Effect.fromResult(result));

const applyWith =
  (binding: ImagesBinding) =>
  (
    image: Raster.RasterImage,
    operation: Operation,
  ): Effect.Effect<Raster.RasterImage, MediaError.TransformError> =>
    Operation.match(operation, {
      Resample: ({ width, height, kernel }) =>
        // Cloudflare picks its own filter; nearest neighbour is the core's, as on every backend.
        kernel === "nearest"
          ? exact(Raster.resizeNearest(image, width, height))
          : tryApply(name, operation, async () =>
              rgbaOf(
                binding
                  .input(Png.streamOf(await pngOf(image)))
                  .transform({ width, height, fit: "squeeze" }),
              ),
            ).pipe(
              Effect.flatMap((data) =>
                Effect.fromResult(Raster.make(width, height, data, name)).pipe(
                  Effect.mapError(
                    () =>
                      new MediaError.TransformError({
                        backend: name,
                        operation: operation._tag,
                        reason: `Cloudflare returned ${data.length} bytes, not ${width}×${height} RGBA`,
                      }),
                  ),
                ),
              ),
            ),
      Crop: ({ rect }) => exact(Raster.crop(image, rect)),
      Rotate: ({ degrees }) => Effect.succeed(Raster.rotate(image, degrees)),
      Flip: ({ axis }) => Effect.succeed(Raster.flip(image, axis)),
      Pad: (pad) => exact(Raster.pad(image, pad, pad.background)),
    });

const thumbnailFormats = {
  avif: "image/avif",
  gif: "image/gif",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
} as const satisfies { readonly [F in MediaType.ImageFormat]?: Exclude<OutputFormat, "rgba"> };

/** The largest image Cloudflare transforms: 100 megapixels. */
const MAX_SOURCE_PIXELS = 100_000_000;

const shrinkWith =
  (binding: ImagesBinding) =>
  (
    image: Encoded.EncodedImage,
    size: ThumbnailSize,
    options: EncodeOptions,
  ): Effect.Effect<
    Encoded.EncodedImage,
    | MediaError.DecodeError
    | MediaError.EncodeError
    | MediaError.UnsupportedFormat
    | MediaError.ResourceLimitExceeded
  > =>
    Effect.gen(function* () {
      if (!Option.exists(Encoded.format(image), (format) => Array.contains(decodable, format))) {
        return yield* unsupported(name, image.mediaType, "decode");
      }
      // The pixels stay with Cloudflare, so its limit applies and not the Worker's.
      yield* checkDeclaredSize(name, image).pipe(
        Effect.provideService(Limits.Limits, { maxPixels: MAX_SOURCE_PIXELS }),
      );
      const box: TransformOptions =
        size.height === undefined
          ? { width: size.width, fit: "scale-down" }
          : { width: size.width, height: size.height, fit: "scale-down" };
      const encoders: Encoders<Uint8Array> = Record.map(
        thumbnailFormats,
        (mediaType, format) => async (input: Uint8Array, encode: EncodeOptions) => {
          const output = await binding
            .input(Png.streamOf(input))
            .transform(box)
            .output({
              format: mediaType,
              quality: encode.lossless === true && format === "webp" ? 100 : quality(encode),
              anim: false,
            });
          return Png.collect(output.image());
        },
      );
      return yield* encodeWith(name, encoders, image.bytes, options);
    });

/** The backend over a Worker's Images binding, such as `env.IMAGES`. */
export const make = (binding: ImagesBinding): ImageBackend["Service"] => ({
  name,
  decode: decodeWith(binding),
  encode: encodeFor(binding),
  apply: applyWith(binding),
  thumbnail: shrinkWith(binding),
});

/**
 * The backend over a Worker's Images binding, such as `env.IMAGES`. Its
 * `Image.thumbnail` is one Cloudflare transformation, billed once, and the
 * pixels never reach the Worker. So it takes a source up to Cloudflare's own
 * 100 megapixels, whatever `Limits` allow the Worker to hold.
 */
export const layer = (binding: ImagesBinding): Layer.Layer<ImageBackend> =>
  Layer.succeed(ImageBackend, make(binding));

/** `Image.thumbnail` on this backend, for a caller with no `ImageBackend` in its context. */
export const thumbnail = (
  binding: ImagesBinding,
  bytes: Uint8Array,
  size: ThumbnailSize,
  options: EncodeOptions,
  decodeOptions?: DecodeOptions,
): Effect.Effect<Encoded.EncodedImage, Image.ImageError> =>
  Image.thumbnail(bytes, size, options, decodeOptions).pipe(
    Effect.provideService(ImageBackend, make(binding)),
  );
