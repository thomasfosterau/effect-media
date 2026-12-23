/**
 * Decoding, transforming and encoding images with whichever `ImageBackend` is
 * provided.
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Encoded from "./Encoded.ts";
import * as Exif from "./Exif.ts";
import {
  checkAnimation,
  checkDeclaredSize,
  ImageBackend,
  type DecodeOptions,
  type EncodeOptions,
  type ThumbnailSize,
} from "./ImageBackend.ts";
import * as Limits from "./Limits.ts";
import * as MediaError from "./MediaError.ts";
import { isRasterImage, type RasterImage } from "./Raster.ts";
import * as Transform from "./Transform.ts";

/** Any error the image functions can fail with. */
export type ImageError =
  | MediaError.DecodeError
  | MediaError.EncodeError
  | MediaError.UnsupportedFormat
  | MediaError.UnsupportedOperation
  | MediaError.InvalidDimensions
  | MediaError.InvalidTransform
  | MediaError.ResourceLimitExceeded
  | MediaError.TransformError;

/** A decoded image and the EXIF orientation it was stored with. */
export interface Decoded {
  readonly raster: RasterImage;
  readonly orientation: Exif.Orientation;
}

/**
 * Identifies the format of some bytes and decodes them. Fails with
 * `ResourceLimitExceeded` when the image holds more pixels than the current
 * {@link Limits.Limits} allow, checked from the header before decoding where
 * the format allows and on the decoded pixels otherwise. Fails with
 * `UnsupportedOperation` for an animated image, unless `options` ask for its
 * first frame.
 */
export const decode = (
  bytes: Uint8Array,
  options?: DecodeOptions,
): Effect.Effect<Decoded, ImageError, ImageBackend> =>
  Effect.gen(function* () {
    const encoded = yield* Encoded.fromBytes(bytes);
    const backend = yield* ImageBackend;
    yield* checkAnimation(backend.name, encoded, options);
    yield* checkDeclaredSize(backend.name, encoded);
    const raster = yield* backend.decode(encoded);
    yield* Limits.ensurePixels(raster, { backend: backend.name, mediaType: encoded.mediaType });

    return { raster, orientation: Encoded.orientation(encoded) };
  });

/**
 * Runs a pipeline on decoded pixels. `orientation` is used by `AutoOrient`.
 * Fails with `ResourceLimitExceeded` before running anything when an image
 * the pipeline produces would be over the current {@link Limits.Limits}.
 */
export const transform: {
  (
    pipeline: Transform.Pipeline,
    orientation?: Exif.Orientation,
  ): (self: RasterImage) => Effect.Effect<RasterImage, ImageError, ImageBackend>;
  (
    self: RasterImage,
    pipeline: Transform.Pipeline,
    orientation?: Exif.Orientation,
  ): Effect.Effect<RasterImage, ImageError, ImageBackend>;
} = dual(
  (args) => isRasterImage(args[0]),
  (self: RasterImage, pipeline: Transform.Pipeline, orientation: Exif.Orientation = 1) =>
    Effect.gen(function* () {
      const limits = yield* Limits.Limits;
      const planned = yield* Effect.fromResult(Transform.plan(self, pipeline, orientation, limits));
      const backend = yield* ImageBackend;
      return yield* Effect.reduce(
        planned.operations,
        () => self,
        (image: RasterImage, operation) => backend.apply(image, operation),
      );
    }),
);

/** Encodes pixels to a format. */
export const encode: {
  (
    options: EncodeOptions,
  ): (self: RasterImage) => Effect.Effect<Encoded.EncodedImage, ImageError, ImageBackend>;
  (
    self: RasterImage,
    options: EncodeOptions,
  ): Effect.Effect<Encoded.EncodedImage, ImageError, ImageBackend>;
} = dual(2, (self: RasterImage, options: EncodeOptions) =>
  Effect.gen(function* () {
    const backend = yield* ImageBackend;
    return yield* backend.encode(self, options);
  }),
);

/** Decodes bytes, runs a pipeline and encodes the result: the usual one-shot job. */
export const process = (
  bytes: Uint8Array,
  pipeline: Transform.Pipeline,
  options: EncodeOptions,
  decodeOptions?: DecodeOptions,
): Effect.Effect<Encoded.EncodedImage, ImageError, ImageBackend> =>
  Effect.gen(function* () {
    const { raster, orientation } = yield* decode(bytes, decodeOptions);
    const transformed = yield* transform(raster, pipeline, orientation);
    return yield* encode(transformed, options);
  });

const isEdge = (edge: number): boolean => Number.isInteger(edge) && edge > 0;

/**
 * Turns an image upright, shrinks it to fit inside the box and encodes it. The
 * image keeps its aspect ratio and is never enlarged.
 *
 * A backend that can shrink as it reads, such as sharp or Cloudflare Images,
 * does it all in one step, without the full-size pixels: faster, and light
 * enough for a large photo on a small machine. Others decode and resize. So
 * unlike {@link process}, whose results agree closely across backends, each
 * engine picks its own filter here and the pixels differ slightly.
 */
export const thumbnail = (
  bytes: Uint8Array,
  size: ThumbnailSize,
  options: EncodeOptions,
  decodeOptions?: DecodeOptions,
): Effect.Effect<Encoded.EncodedImage, ImageError, ImageBackend> =>
  Effect.gen(function* () {
    const backend = yield* ImageBackend;
    if (!isEdge(size.width) || !isEdge(size.height ?? size.width)) {
      return yield* new MediaError.InvalidDimensions({
        backend: backend.name,
        width: size.width,
        height: size.height ?? size.width,
      });
    }
    if (backend.thumbnail === undefined) {
      const fitted = Transform.resize({ ...size, fit: "inside", withoutEnlargement: true });
      return yield* process(bytes, [Transform.autoOrient(), fitted], options, decodeOptions);
    }
    const image = yield* Encoded.fromBytes(bytes);
    yield* checkAnimation(backend.name, image, decodeOptions);
    return yield* backend.thumbnail(image, size, options);
  });

/**
 * Decodes once and produces one output per variant, such as a set of
 * responsive image widths in several formats.
 */
export const variants = <
  const V extends { readonly pipeline: Transform.Pipeline; readonly options: EncodeOptions },
>(
  bytes: Uint8Array,
  list: ReadonlyArray<V>,
  decodeOptions?: DecodeOptions,
): Effect.Effect<
  ReadonlyArray<{ readonly variant: V; readonly image: Encoded.EncodedImage }>,
  ImageError,
  ImageBackend
> =>
  Effect.gen(function* () {
    const { raster, orientation } = yield* decode(bytes, decodeOptions);
    const backend = yield* ImageBackend;
    const limits = yield* Limits.Limits;
    // Planning is pure, so every pipeline is checked before any pixels move.
    const plans = yield* Effect.forEach(
      list,
      (variant) =>
        Effect.fromResult(Transform.plan(raster, variant.pipeline, orientation, limits)).pipe(
          Effect.map(({ operations }) => ({ variant, operations })),
        ),
      { concurrency: 1 },
    );
    // Steps every variant starts with (typically the orientation fix) run once.
    const shared = sharedPrefix(plans.map(({ operations }) => operations));
    const run = (image: RasterImage, operations: ReadonlyArray<Transform.Operation>) =>
      Effect.reduce(
        operations,
        () => image,
        (current: RasterImage, operation) => backend.apply(current, operation),
      );
    const base = yield* run(raster, shared);
    return yield* Effect.forEach(
      plans,
      ({ variant, operations }) =>
        run(base, operations.slice(shared.length)).pipe(
          Effect.flatMap(encode(variant.options)),
          Effect.map((image) => ({ variant, image })),
        ),
      // One at a time: each variant holds a full-size intermediate raster.
      { concurrency: 1 },
    );
  });

const sharedPrefix = <A>(lists: ReadonlyArray<ReadonlyArray<A>>): ReadonlyArray<A> => {
  const [first = [], ...rest] = lists;
  const length = Array.findFirstIndex(
    first,
    (item, index) =>
      !rest.every((other) => index < other.length && Equal.equals(other[index], item)),
  ).pipe(Option.getOrElse(() => first.length));
  return first.slice(0, length);
};
