/**
 * An `ImageBackend` on sharp (libvips). Each primitive runs as its own sharp
 * pipeline over raw pixels, because sharp reorders the operations of a single
 * pipeline and the core plan depends on their order.
 */
import * as Color from "@thomasfosterau/effect-media/Color";
import type { EncodedImage } from "@thomasfosterau/effect-media/Encoded";
import {
  ImageBackend,
  quality,
  encodeWith,
  tryApply,
  tryDecode,
  unsupported,
  type EncodeOptions,
  type Encoders,
} from "@thomasfosterau/effect-media/ImageBackend";
import * as Limits from "@thomasfosterau/effect-media/Limits";
import type * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as MediaType from "@thomasfosterau/effect-media/MediaType";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import { Operation } from "@thomasfosterau/effect-media/Transform";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import sharp, { type Color as SharpColor, type OutputInfo, type Sharp } from "sharp";

const name = "sharp";

const decodable: ReadonlyArray<MediaType.ImageFormat> = [
  "avif",
  "gif",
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
  const [r, g, b, a] = Color.toRgba8(color);
  return { r, g, b, alpha: a / 255 };
};

const decode = (image: EncodedImage) =>
  Effect.gen(function* () {
    const format = MediaType.toImageFormat(image.mediaType).pipe(
      Option.filter((f) => Array.contains(decodable, f)),
    );
    if (Option.isNone(format)) {
      return yield* unsupported(name, image.mediaType, "decode");
    }
    const { maxPixels } = yield* Limits.Limits;
    const metadata = yield* tryDecode(name, image, () =>
      sharp(image.bytes, { limitInputPixels: false }).metadata(),
    );
    yield* Limits.ensurePixels(
      { width: metadata.width ?? 0, height: metadata.height ?? 0 },
      { backend: name, mediaType: image.mediaType },
    );
    // No `.rotate()`: pixels come back as stored, and `Transform.autoOrient` turns them.
    const decoded = yield* tryDecode(name, image, () =>
      sharp(image.bytes, { failOn: "error", limitInputPixels: maxPixels })
        .toColourspace("srgb")
        .ensureAlpha()
        .raw({ depth: "uchar" })
        .toBuffer({ resolveWithObject: true }),
    );
    return yield* Effect.fromOption(toRaster(decoded)).pipe(
      Effect.mapError(
        () =>
          new MediaError.DecodeError({
            backend: name,
            mediaType: image.mediaType,
            reason: `libvips returned ${decoded.info.channels} channels, not RGBA`,
          }),
      ),
    );
  });

const bytesOf = async (pipeline: Sharp): Promise<Uint8Array> => {
  const bytes = await pipeline.toBuffer();
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
};

const encoders: Encoders<Raster.RasterImage> = {
  avif: (image, options) =>
    bytesOf(
      toSharp(image).avif({ quality: quality(options), lossless: options.lossless ?? false }),
    ),
  gif: (image) => bytesOf(toSharp(image).gif()),
  jpeg: (image, options) => bytesOf(toSharp(image).jpeg({ quality: quality(options) })),
  png: (image) => bytesOf(toSharp(image).png()),
  tiff: (image, options) => bytesOf(toSharp(image).tiff({ quality: quality(options) })),
  webp: (image, options) =>
    bytesOf(
      toSharp(image).webp({ quality: quality(options), lossless: options.lossless ?? false }),
    ),
};

const encode = (image: Raster.RasterImage, options: EncodeOptions) =>
  encodeWith(name, encoders, image, options);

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

/** The sharp backend. sharp loads its native addon when this module is imported. */
export const layer: Layer.Layer<ImageBackend> = Layer.succeed(ImageBackend, {
  name,
  decode,
  encode,
  apply,
});
