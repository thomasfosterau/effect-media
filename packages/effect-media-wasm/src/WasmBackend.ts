/**
 * An `ImageBackend` on the jSquash WebAssembly codecs (MozJPEG, OxiPNG's PNG
 * codec, libwebp, libavif) and Squoosh's resampler. Exact pixel operations use
 * the core's own kernels.
 */
import decodeAvif, { init as initAvifDecode } from "@jsquash/avif/decode.js";
import encodeAvif, { init as initAvifEncode } from "@jsquash/avif/encode.js";
import decodeJpeg, { init as initJpegDecode } from "@jsquash/jpeg/decode.js";
import encodeJpeg, { init as initJpegEncode } from "@jsquash/jpeg/encode.js";
import decodePng, { init as initPng } from "@jsquash/png/decode.js";
import encodePng from "@jsquash/png/encode.js";
import initResize, { resize as wasmResize } from "@jsquash/resize/lib/resize/pkg/squoosh_resize.js";
import decodeWebp, { init as initWebpDecode } from "@jsquash/webp/decode.js";
import encodeWebp, { init as initWebpEncode } from "@jsquash/webp/encode.js";
import * as Encoded from "@thomasfosterau/effect-media/Encoded";
import type { EncodedImage } from "@thomasfosterau/effect-media/Encoded";
import {
  checkDeclaredSize,
  ImageBackend,
  quality,
  effortOn,
  encodeWith,
  tryDecode,
  toSrgb,
  tryLoad,
  unsupported,
  type EncodeOptions,
  type Encoders,
  type EncoderSettings,
} from "@thomasfosterau/effect-media/ImageBackend";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as MediaType from "@thomasfosterau/effect-media/MediaType";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import * as Transform from "@thomasfosterau/effect-media/Transform";
import { Operation, type Kernel } from "@thomasfosterau/effect-media/Transform";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";

const name = "wasm";

/**
 * Compiled codec modules, for runtimes where the codecs cannot fetch their own
 * `.wasm` files (Node, Cloudflare Workers). `webpEncode` must be the SIMD build
 * (`webp_enc_simd.wasm`) wherever WebAssembly SIMD is available, which is every
 * current runtime.
 */
export interface Modules {
  readonly avifDecode: WebAssembly.Module;
  readonly avifEncode: WebAssembly.Module;
  readonly jpegDecode: WebAssembly.Module;
  readonly jpegEncode: WebAssembly.Module;
  readonly png: WebAssembly.Module;
  readonly resize: WebAssembly.Module;
  readonly webpDecode: WebAssembly.Module;
  readonly webpEncode: WebAssembly.Module;
}

/** The `.wasm` file behind each of {@link Modules}, as a package specifier. */
export const moduleFiles = {
  avifDecode: "@jsquash/avif/codec/dec/avif_dec.wasm",
  avifEncode: "@jsquash/avif/codec/enc/avif_enc.wasm",
  jpegDecode: "@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm",
  jpegEncode: "@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm",
  png: "@jsquash/png/codec/pkg/squoosh_png_bg.wasm",
  resize: "@jsquash/resize/lib/resize/pkg/squoosh_resize_bg.wasm",
  webpDecode: "@jsquash/webp/codec/dec/webp_dec.wasm",
  webpEncode: "@jsquash/webp/codec/enc/webp_enc_simd.wasm",
} as const satisfies { readonly [K in keyof Modules]: string };

type Codec = keyof Modules;

/** Where each codec's module comes from: compiled already, or compiled on first use. */
export type ModuleSource = Modules | ((codec: Codec) => PromiseLike<WebAssembly.Module>);

const initializers = {
  avifDecode: Option.match({ onNone: () => initAvifDecode(), onSome: initAvifDecode }),
  avifEncode: Option.match({ onNone: () => initAvifEncode(), onSome: initAvifEncode }),
  jpegDecode: Option.match({ onNone: () => initJpegDecode(), onSome: initJpegDecode }),
  jpegEncode: Option.match({ onNone: () => initJpegEncode(), onSome: initJpegEncode }),
  png: (module) => initPng(Option.getOrUndefined(module)),
  resize: (module) => initResize(Option.getOrUndefined(module)),
  webpDecode: Option.match({ onNone: () => initWebpDecode(), onSome: initWebpDecode }),
  webpEncode: Option.match({ onNone: () => initWebpEncode(), onSome: initWebpEncode }),
} satisfies {
  readonly [K in Codec]: (module: Option.Option<WebAssembly.Module>) => PromiseLike<object | void>;
};

const moduleOf = async (
  source: Option.Option<ModuleSource>,
  codec: Codec,
): Promise<Option.Option<WebAssembly.Module>> =>
  Option.match(source, {
    onNone: () => Option.none(),
    onSome: async (from) =>
      Option.some(Predicate.isFunction(from) ? await from(codec) : from[codec]),
  });

const load = (
  source: Option.Option<ModuleSource>,
  codec: Codec,
): Effect.Effect<void, MediaError.BackendUnavailable> =>
  tryLoad(name, async () => {
    await initializers[codec](await moduleOf(source, codec));
  });

// The codecs read `.buffer` whole, so hand them memory of their own.
const ownBuffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

const ownsBuffer = (data: Uint8Array): data is Uint8Array<ArrayBuffer> =>
  data.buffer instanceof ArrayBuffer &&
  data.byteOffset === 0 &&
  data.byteLength === data.buffer.byteLength;

const toImageData = (image: Raster.RasterImage): ImageData => ({
  // The PNG encoder reads `.buffer` whole, so a view into a larger buffer is copied out.
  data: ownsBuffer(image.data)
    ? new Uint8ClampedArray(image.data.buffer)
    : new Uint8ClampedArray(image.data),
  width: image.width,
  height: image.height,
  colorSpace: "srgb",
});

const fromImageData = (image: ImageData) =>
  Raster.make(
    image.width,
    image.height,
    // Every decoder hands back memory of its own, so the raster takes it over.
    new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength),
    name,
  );

type Decoders = {
  readonly [F in MediaType.ImageFormat]?: (
    buffer: ArrayBuffer,
  ) => Promise<Option.Option<ImageData>>;
};

const decoders: Decoders = {
  // libavif reports failure by resolving to nothing rather than rejecting.
  avif: (buffer) => decodeAvif(buffer).then(Option.fromNullishOr),
  // MozJPEG leaves EXIF orientation alone unless asked; `Transform.autoOrient` applies it.
  jpeg: (buffer) => decodeJpeg(buffer).then(Option.some),
  png: (buffer) => decodePng(buffer).then(Option.some),
  webp: (buffer) => decodeWebp(buffer).then(Option.some),
};

const settings: EncoderSettings = {
  avif: ["effort", "chromaSubsampling"],
  jpeg: ["progressive", "chromaSubsampling"],
  webp: ["effort"],
};

// libavif's and MozJPEG's names for the ways of storing colour.
const avifSubsample = { "4:2:0": 1, "4:4:4": 3 } as const;
const jpegSubsample = { "4:2:0": 2, "4:4:4": 1 } as const;

const encoders: Encoders<Raster.RasterImage> = {
  avif: async (image, options) =>
    new Uint8Array(
      await encodeAvif(toImageData(image), {
        quality: options.lossless === true ? 100 : quality(options),
        lossless: options.lossless ?? false,
        // A speed, so the scale runs down.
        speed: effortOn(options, { fastest: 10, slowest: 0, standard: 6 }),
        subsample:
          avifSubsample[
            options.chromaSubsampling ?? (options.lossless === true ? "4:4:4" : "4:2:0")
          ],
      }),
    ),
  jpeg: async (image, options) =>
    new Uint8Array(
      await encodeJpeg(toImageData(image), {
        quality: quality(options),
        progressive: options.progressive ?? true,
        // Left to itself, MozJPEG picks by quality.
        auto_subsample: options.chromaSubsampling === undefined,
        chroma_subsample: jpegSubsample[options.chromaSubsampling ?? "4:2:0"],
      }),
    ),
  png: async (image) => new Uint8Array(await encodePng(toImageData(image))),
  webp: async (image, options) =>
    new Uint8Array(
      await encodeWebp(toImageData(image), {
        method: effortOn(options, { fastest: 0, slowest: 6, standard: 4 }),
        ...(options.lossless === true ? { lossless: 1, exact: 1 } : { quality: quality(options) }),
      }),
    ),
};

type Ready = (codec: Codec) => Effect.Effect<void>;

type CodecFor = { readonly [F in MediaType.ImageFormat]?: Codec };

const decoderCodec = {
  avif: "avifDecode",
  jpeg: "jpegDecode",
  png: "png",
  webp: "webpDecode",
} as const satisfies CodecFor;

const encoderCodec = {
  avif: "avifEncode",
  jpeg: "jpegEncode",
  png: "png",
  webp: "webpEncode",
} as const satisfies CodecFor;

const codecFor = (table: CodecFor, format: MediaType.ImageFormat): Option.Option<Codec> =>
  Option.fromUndefinedOr(table[format]);

const readyFor = (ready: Ready, table: CodecFor, format: MediaType.ImageFormat) =>
  Option.match(codecFor(table, format), { onNone: () => Effect.void, onSome: ready });

const decode = (ready: Ready) => (image: EncodedImage) =>
  Option.match(
    Option.flatMap(MediaType.toImageFormat(image.mediaType), (format) =>
      Option.map(Option.fromUndefinedOr(decoders[format]), (run) => ({ format, run })),
    ),
    {
      onNone: () => Effect.fail(unsupported(name, image.mediaType, "decode")),
      // The codecs allocate whatever the header asks for, so check it first.
      onSome: ({ format, run }) =>
        checkDeclaredSize(name, image).pipe(
          Effect.andThen(readyFor(ready, decoderCodec, format)),
          Effect.andThen(tryDecode(name, image, () => run(ownBuffer(image.bytes)))),
          Effect.flatMap(
            Option.match({
              onNone: () =>
                Effect.fail(
                  new MediaError.DecodeError({
                    backend: name,
                    mediaType: image.mediaType,
                    reason: "decoding failed",
                  }),
                ),
              onSome: (decoded) =>
                Effect.fromResult(fromImageData(decoded)).pipe(
                  Effect.mapError(
                    (cause) =>
                      new MediaError.DecodeError({
                        backend: name,
                        mediaType: image.mediaType,
                        reason: cause.message,
                        cause,
                      }),
                  ),
                  // The codecs hand over colours as stored, whatever profile they are in.
                  Effect.flatMap((raster) => toSrgb(name, image, raster)),
                  Effect.flatMap((raster) => upright(image, raster)),
                ),
            }),
          ),
        ),
    },
  );

// libavif leaves an AVIF's container rotation and mirroring to the caller, and
// backends return AVIF and HEIF pixels with it applied.
const upright = (
  image: EncodedImage,
  raster: Raster.RasterImage,
): Effect.Effect<Raster.RasterImage> => {
  const orientation = Encoded.containerOrientation(image);
  return orientation === 1
    ? Effect.succeed(raster)
    : Effect.orDie(
        Effect.fromResult(
          Transform.plan(raster, [Transform.autoOrient()], orientation, {
            maxPixels: Number.POSITIVE_INFINITY,
          }),
        ),
      ).pipe(
        Effect.flatMap(({ operations }) =>
          Effect.reduce(
            operations,
            () => raster,
            (acc, operation) => applyLoaded(acc, operation),
          ),
        ),
      );
};

const encode = (ready: Ready) => (image: Raster.RasterImage, options: EncodeOptions) =>
  readyFor(ready, encoderCodec, options.format).pipe(
    Effect.andThen(encodeWith(name, encoders, image, options, settings)),
  );

// Squoosh's resampler, by index; nearest neighbour comes from the core.
const resizeMethod = {
  linear: 0,
  cubic: 1,
  mitchell: 2,
  lanczos3: 3,
} as const satisfies { readonly [K in Exclude<Kernel, "nearest">]: number };

const resample = (
  image: Raster.RasterImage,
  width: number,
  height: number,
  kernel: Kernel,
): Result.Result<Raster.RasterImage, MediaError.InvalidDimensions> => {
  if (kernel === "nearest") {
    return Raster.resizeNearest(image, width, height);
  }
  // Premultiplied, in gamma-encoded sRGB: what sharp does, so the backends agree.
  const out = wasmResize(
    image.data,
    image.width,
    image.height,
    width,
    height,
    resizeMethod[kernel],
    true,
    false,
  );
  return Raster.make(
    width,
    height,
    new Uint8Array(out.buffer, out.byteOffset, out.byteLength),
    name,
  );
};

const apply =
  (ready: Ready) =>
  (image: Raster.RasterImage, operation: Operation): Effect.Effect<Raster.RasterImage> =>
    Operation.guards.Resample(operation) && operation.kernel !== "nearest"
      ? ready("resize").pipe(Effect.andThen(applyLoaded(image, operation)))
      : applyLoaded(image, operation);

const applyLoaded = (
  image: Raster.RasterImage,
  operation: Operation,
): Effect.Effect<Raster.RasterImage> =>
  // The plan only produces operations that fit the image, so a failure here is a defect.
  Effect.orDie(
    Effect.suspend(() =>
      Effect.fromResult(
        Operation.match(operation, {
          Resample: ({ width, height, kernel }) => resample(image, width, height, kernel),
          Crop: ({ rect }) => Raster.crop(image, rect),
          Rotate: ({ degrees }) => Result.succeed(Raster.rotate(image, degrees)),
          Flip: ({ axis }) => Result.succeed(Raster.flip(image, axis)),
          Pad: (pad) => Raster.pad(image, pad, pad.background),
        }),
      ),
    ),
  );

/** How {@link make} loads the codecs. */
export interface Options {
  /**
   * Load every codec while building the backend, so one that cannot load fails
   * the layer. By default each codec loads on first use, and one that cannot
   * load is a defect there.
   */
  readonly eager?: boolean;
}

/**
 * Builds the backend. Without `modules`, each codec fetches its `.wasm` file
 * next to its own module, which works in browsers, Deno and bundlers that copy
 * the files. A codec loads once, the first time an image needs it.
 */
export const make = (
  modules?: ModuleSource,
  options?: Options,
): Effect.Effect<ImageBackend["Service"], MediaError.BackendUnavailable> =>
  Effect.gen(function* () {
    const source = Option.fromUndefinedOr(modules);
    const loaders = yield* Effect.all(
      Record.map(moduleFiles, (_file, codec) => Effect.cached(load(source, codec))),
      { concurrency: 1 },
    );
    if (options?.eager === true) {
      yield* Effect.all(loaders, { concurrency: "unbounded", discard: true });
    }
    // A codec that loaded at build time cannot fail later, and one that never
    // loads is a broken deployment rather than a property of the image.
    const ready: Ready = (codec) => Effect.orDie(loaders[codec]);

    return { name, decode: decode(ready), encode: encode(ready), apply: apply(ready) };
  });

/** The backend, with each codec fetching its own `.wasm` file. */
export const layer: Layer.Layer<ImageBackend, MediaError.BackendUnavailable> = Layer.effect(
  ImageBackend,
  make(),
);

/** The backend, from codec modules compiled by the caller. */
export const layerWithModules = (
  modules: ModuleSource,
  options?: Options,
): Layer.Layer<ImageBackend, MediaError.BackendUnavailable> =>
  Layer.effect(ImageBackend, make(modules, options));
