/**
 * The service an image engine provides. Backends only decode, encode and apply
 * primitive operations; `Image` plans the pipeline, so geometry is identical
 * whichever backend runs it.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Option from "effect/Option";
import * as Encoded from "./Encoded.ts";
import { EncodedImage } from "./Encoded.ts";
import * as Dimensions from "./internal/dimensions.ts";
import * as Profile from "./internal/profile.ts";
import * as Limits from "./Limits.ts";
import {
  DecodeError,
  EncodeError,
  BackendUnavailable,
  type ResourceLimitExceeded,
  TransformError,
  UnsupportedFormat,
  UnsupportedOperation,
} from "./MediaError.ts";
import { imageFormatMediaType, type ImageFormat, type MediaType } from "./MediaType.ts";
import type { RasterImage } from "./Raster.ts";
import type { Operation } from "./Transform.ts";

/**
 * What to encode to. `quality` is a whole number from 1 to 100 for lossy
 * formats; anything else fails with `EncodeError`. Without it, backends use
 * the format's default.
 */
export interface EncodeOptions {
  readonly format: ImageFormat;
  readonly quality?: number;
  /** Encode losslessly, where the format supports it (WebP, AVIF). */
  readonly lossless?: boolean;
}

/** How to read an image. */
export interface DecodeOptions {
  /**
   * What to do with an image of several frames: `"fail"` with
   * `UnsupportedOperation`, the default, or decode the `"firstFrame"` and drop
   * the rest. Test for one with `Encoded.frameCount`.
   */
  readonly animated?: "fail" | "firstFrame";
}

type Qualities = { readonly [F in ImageFormat]?: number };

const defaultQuality: Qualities = { avif: 50, jpeg: 80, webp: 80 };

/**
 * The quality to encode at: the requested one, or the format's default (80 for
 * JPEG and WebP, 50 for AVIF), so that every backend picks the same.
 */
export const quality = (options: EncodeOptions): number =>
  options.quality ?? defaultQuality[options.format] ?? 80;

/** An image engine, such as sharp or the WebAssembly codecs. */
export class ImageBackend extends Context.Service<
  ImageBackend,
  {
    /** A short name, used in errors: `"sharp"`, `"wasm"`. */
    readonly name: string;
    /**
     * Decodes to 8-bit sRGB pixels as stored, without applying EXIF orientation:
     * the first frame of an animated image, which `Image` lets through only when
     * its caller asked for that. Colours are converted from the profile the image
     * carries; {@link toSrgb} does it where the engine does not.
     */
    readonly decode: (
      image: EncodedImage,
    ) => Effect.Effect<RasterImage, DecodeError | UnsupportedFormat | ResourceLimitExceeded>;
    readonly encode: (
      image: RasterImage,
      options: EncodeOptions,
    ) => Effect.Effect<EncodedImage, EncodeError | UnsupportedFormat>;
    /** Applies one planned primitive. */
    readonly apply: (
      image: RasterImage,
      operation: Operation,
    ) => Effect.Effect<RasterImage, UnsupportedOperation | TransformError>;
  }
>()("@thomasfosterau/effect-media/ImageBackend") {}

// --- for backend authors -------------------------------------------------------

/** The error a backend reports for a format it cannot read or write. */
export const unsupported = (
  backend: string,
  mediaType: MediaType,
  direction: "decode" | "encode",
): UnsupportedFormat => new UnsupportedFormat({ backend, mediaType, direction });

/** Runs a codec's decoding promise, reporting a rejection as `DecodeError`. */
export const tryDecode = <A>(
  backend: string,
  image: EncodedImage,
  run: () => PromiseLike<A>,
): Effect.Effect<A, DecodeError> =>
  Effect.tryPromise({
    try: async () => run(),
    catch: (cause) =>
      new DecodeError({
        backend,
        mediaType: image.mediaType,
        reason: Predicate.isError(cause) ? cause.message : "unknown failure",
        cause,
      }),
  });

const reasonOf = (cause: unknown): string =>
  Predicate.isError(cause) ? cause.message : "unknown failure";

/** Runs an engine's promise for one operation, reporting a rejection as `TransformError`. */
export const tryApply = <A>(
  backend: string,
  operation: Operation,
  run: () => PromiseLike<A>,
): Effect.Effect<A, TransformError> =>
  Effect.tryPromise({
    try: async () => run(),
    catch: (cause) =>
      new TransformError({ backend, operation: operation._tag, reason: reasonOf(cause), cause }),
  });

/** Runs a backend's setup promise, reporting a rejection as `BackendUnavailable`. */
export const tryLoad = <A>(
  backend: string,
  run: () => PromiseLike<A>,
): Effect.Effect<A, BackendUnavailable> =>
  Effect.tryPromise({
    try: async () => run(),
    catch: (cause) => new BackendUnavailable({ backend, reason: reasonOf(cause), cause }),
  });

/** Runs a codec's encoding promise, reporting a rejection as `EncodeError`. */
export const tryEncode = (
  backend: string,
  format: ImageFormat,
  run: () => PromiseLike<Uint8Array>,
): Effect.Effect<EncodedImage, EncodeError> => {
  const mediaType = imageFormatMediaType[format];
  return Effect.tryPromise({
    try: async () => new EncodedImage({ bytes: await run(), mediaType }),
    catch: (cause) =>
      new EncodeError({
        backend,
        mediaType,
        reason: Predicate.isError(cause) ? cause.message : "unknown failure",
        cause,
      }),
  });
};

/** A backend's encoders, by format; a missing format is unsupported. */
export type Encoders<I> = {
  readonly [F in ImageFormat]?: (image: I, options: EncodeOptions) => PromiseLike<Uint8Array>;
};

const validQuality = ({ quality: q }: EncodeOptions): boolean =>
  q === undefined || (Number.isInteger(q) && q >= 1 && q <= 100);

/**
 * Encodes with the encoder for `options.format`. Fails with `UnsupportedFormat`
 * when there is none, and with `EncodeError` for a `quality` outside 1 to 100,
 * so every backend rejects it the same way.
 */
export const encodeWith = <I>(
  backend: string,
  encoders: Encoders<I>,
  image: I,
  options: EncodeOptions,
): Effect.Effect<EncodedImage, EncodeError | UnsupportedFormat> => {
  const mediaType = imageFormatMediaType[options.format];
  const encoder = encoders[options.format];
  if (encoder === undefined) {
    return Effect.fail(unsupported(backend, mediaType, "encode"));
  }
  return validQuality(options)
    ? tryEncode(backend, options.format, () => encoder(image, options))
    : Effect.fail(
        new EncodeError({
          backend,
          mediaType,
          reason: `quality must be a whole number from 1 to 100, not ${String(options.quality)}`,
        }),
      );
};

/**
 * Checks the size an image's header declares against the current
 * {@link Limits.Limits} before any pixels are allocated, so a small file that
 * claims to be huge fails with `ResourceLimitExceeded` instead of exhausting
 * memory. A format whose size the library can read but whose header gives none
 * fails with `DecodeError`; other formats pass, and the decoder must guard them.
 */
export const checkDeclaredSize = (
  backend: string,
  image: EncodedImage,
): Effect.Effect<void, DecodeError | ResourceLimitExceeded> =>
  Option.match(Encoded.dimensions(image), {
    onSome: (size) => Limits.ensurePixels(size, { backend, mediaType: image.mediaType }),
    onNone: () =>
      Option.exists(Encoded.format(image), Dimensions.readable)
        ? Effect.fail(
            new DecodeError({
              backend,
              mediaType: image.mediaType,
              reason: "the header does not give the image size",
            }),
          )
        : Effect.void,
  });

/**
 * Fails with `UnsupportedOperation` for an image of several frames, unless
 * `options` ask for the first: no backend decodes an animation, and dropping
 * its frames is the caller's decision. `Image` checks this before `decode`; a
 * backend checks it in entry points of its own.
 */
export const checkAnimation = (
  backend: string,
  image: EncodedImage,
  options: DecodeOptions = {},
): Effect.Effect<void, UnsupportedOperation> => {
  if (options.animated === "firstFrame") {
    return Effect.void;
  }
  const frames = Encoded.frameCount(image);
  return frames > 1
    ? Effect.fail(
        new UnsupportedOperation({
          backend,
          mediaType: image.mediaType,
          operation: "decoding animated images",
          detail: `the image has ${frames} frames; pass animated: "firstFrame" to keep only the first`,
        }),
      )
    : Effect.void;
};

/**
 * Converts decoded pixels to sRGB from the colour space the image declares: an
 * ICC profile in a JPEG, PNG, WebP or AVIF, or the colour codes of an AVIF
 * (`nclx`) or PNG (`cICP`) for Display P3 and BT.2020. For a decoder that leaves
 * colours as stored; pass `icc: "converted"` for one that applies ICC profiles
 * but not colour codes. Overwrites the raster's pixels, so pass one fresh from
 * the decoder.
 *
 * Fails with `DecodeError` for an ICC profile that needs a full colour engine,
 * such as a CMYK one. An unreadable profile, and colour codes for HDR or other
 * primaries, leave the pixels as they are.
 */
export const toSrgb = (
  backend: string,
  image: EncodedImage,
  raster: RasterImage,
  options?: { readonly icc?: "converted" },
): Effect.Effect<RasterImage, DecodeError> =>
  Effect.suspend(() => {
    const problem = Option.flatMap(Encoded.format(image), (format) =>
      Profile.convert(image.bytes, format, raster.data, options?.icc === "converted"),
    );
    return Option.match(problem, {
      onNone: () => Effect.succeed(raster),
      onSome: (reason) =>
        Effect.fail(new DecodeError({ backend, mediaType: image.mediaType, reason })),
    });
  });
