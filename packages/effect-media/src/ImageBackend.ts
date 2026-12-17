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
import * as Limits from "./Limits.ts";
import {
  DecodeError,
  EncodeError,
  BackendUnavailable,
  type ResourceLimitExceeded,
  TransformError,
  UnsupportedFormat,
  type UnsupportedOperation,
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
    /** Decodes to pixels as stored, without applying EXIF orientation. */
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
