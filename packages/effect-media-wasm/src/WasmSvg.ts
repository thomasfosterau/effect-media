/**
 * Renders SVG to pixels with resvg compiled to WebAssembly, in every runtime,
 * including Cloudflare Workers. Text is drawn with the fonts you supply, and
 * nothing outside the document is ever fetched.
 */
import { tryLoad } from "@thomasfosterau/effect-media/ImageBackend";
import * as Limits from "@thomasfosterau/effect-media/Limits";
import * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Raster from "@thomasfosterau/effect-media/Raster";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

const name = "resvg";
const mediaType = "image/svg+xml";

/** The resvg `.wasm` file, as a package specifier. */
export const moduleFile = "@resvg/resvg-wasm/index_bg.wasm";

/** Where the resvg module comes from: compiled already, or compiled on first use. */
export type ModuleSource = WebAssembly.Module | (() => PromiseLike<WebAssembly.Module>);

/** How {@link make} sets up the renderer. */
export interface Options {
  /**
   * Font files (TrueType, OpenType or collections) that text may use. Text in
   * a family not given here falls back to one of these; a Worker has no system
   * fonts, so with none given, text is not drawn.
   */
  readonly fonts?: ReadonlyArray<Uint8Array>;
  /** The family for text that names none, or none that is loaded. */
  readonly defaultFontFamily?: string;
  /** The largest SVG document accepted, in UTF-8 bytes. Defaults to {@link defaultMaxBytes}. */
  readonly maxBytes?: number;
  /** Load resvg while building the renderer, so a module that cannot load fails the layer. */
  readonly eager?: boolean;
}

/** The default for {@link Options.maxBytes}: 1 MiB. */
export const defaultMaxBytes = 1_048_576;

/** The size to render at. Give at most one of `width` and `height`; the other follows the aspect ratio. */
export interface RenderOptions {
  /** The output width in pixels. Without it or `height`, the document's own size is used. */
  readonly width?: number;
  /** The output height in pixels. */
  readonly height?: number;
  /** A CSS colour painted behind the document, such as `"#fff"`. Transparent by default. */
  readonly background?: string;
}

/** The ways {@link SvgRenderer} can fail on a document. */
export type RenderError =
  | MediaError.DecodeError
  | MediaError.InvalidDimensions
  | MediaError.InvalidTransform
  | MediaError.ResourceLimitExceeded;

/** Renders SVG documents to rasters. */
export class SvgRenderer extends Context.Service<
  SvgRenderer,
  {
    /**
     * Renders `svg` to straight-alpha RGBA pixels, which any backend can encode.
     * The output is held to the pixel limit in `Limits.Limits`.
     */
    readonly render: (
      svg: string,
      options?: RenderOptions,
    ) => Effect.Effect<Raster.RasterImage, RenderError>;
  }
>()("@thomasfosterau/effect-media-wasm/WasmSvg/SvgRenderer") {}

// `initWasm` may run only once per process, so every renderer shares one load.
interface Shared {
  loading: Option.Option<Promise<void>>;
}
const shared: Shared = { loading: Option.none() };

const initialise = async (source: ModuleSource): Promise<void> => {
  await initWasm(Predicate.isFunction(source) ? await source() : source);
};

const load = (source: ModuleSource): Effect.Effect<void, MediaError.BackendUnavailable> =>
  tryLoad(name, async () => {
    const loading = Option.getOrElse(shared.loading, () => {
      const started = initialise(source).catch((cause: unknown) => {
        // A failed load can be tried again.
        shared.loading = Option.none();
        throw cause;
      });
      shared.loading = Option.some(started);
      return started;
    });
    await loading;
  });

const validSize = (size: Option.Option<number>): boolean =>
  Option.match(size, {
    onNone: () => true,
    onSome: (count) => Number.isInteger(count) && count > 0 && count <= Raster.maxDimension,
  });

const invalidSize = (options: RenderOptions): Option.Option<MediaError.InvalidTransform> =>
  options.width !== undefined && options.height !== undefined
    ? Option.some(
        new MediaError.InvalidTransform({
          backend: name,
          index: 0,
          operation: "render",
          detail: "give width or height, not both",
        }),
      )
    : validSize(Option.fromUndefinedOr(options.width)) &&
        validSize(Option.fromUndefinedOr(options.height))
      ? Option.none()
      : Option.some(
          new MediaError.InvalidTransform({
            backend: name,
            index: 0,
            operation: "render",
            detail: `size must be a positive integer up to ${Raster.maxDimension}`,
          }),
        );

const fitTo = (options: RenderOptions) =>
  options.width !== undefined
    ? { mode: "width" as const, value: options.width }
    : options.height !== undefined
      ? { mode: "height" as const, value: options.height }
      : { mode: "original" as const };

// The size resvg renders at, from the document's own size.
const outputSize = (document: { width: number; height: number }, options: RenderOptions) =>
  options.width !== undefined
    ? {
        width: options.width,
        height: Math.ceil((document.height * options.width) / document.width),
      }
    : options.height !== undefined
      ? {
          width: Math.ceil((document.width * options.height) / document.height),
          height: options.height,
        }
      : { width: Math.ceil(document.width), height: Math.ceil(document.height) };

const reasonOf = (cause: unknown): string =>
  Predicate.isError(cause) ? cause.message : String(cause);

const failure = (cause: unknown) =>
  new MediaError.DecodeError({ backend: name, mediaType, reason: reasonOf(cause), cause });

type Document = InstanceType<typeof Resvg>;

const parse = (
  bytes: Uint8Array,
  options: Options,
  render: RenderOptions,
): Effect.Effect<Document, MediaError.DecodeError> =>
  Effect.try({
    try: () =>
      new Resvg(bytes, {
        font: {
          fontBuffers: [...(options.fonts ?? [])],
          ...(options.defaultFontFamily !== undefined && {
            defaultFontFamily: options.defaultFontFamily,
          }),
        },
        fitTo: fitTo(render),
        ...(render.background !== undefined && { background: render.background }),
      }),
    catch: failure,
  });

const draw = (document: Document): Effect.Effect<Raster.RasterImage, RenderError> =>
  Effect.acquireUseRelease(
    Effect.try({ try: () => document.render(), catch: failure }),
    // resvg's pixels are premultiplied; `pixels` is a copy out of its memory.
    (image) =>
      Effect.fromResult(Raster.fromPremultiplied(image.width, image.height, image.pixels, name)),
    (image) => Effect.sync(() => image.free()),
  );

const renderWith =
  (ready: Effect.Effect<void>, options: Options) =>
  (svg: string, render: RenderOptions = {}): Effect.Effect<Raster.RasterImage, RenderError> =>
    Effect.gen(function* () {
      const invalid = invalidSize(render);
      if (Option.isSome(invalid)) return yield* invalid.value;
      const bytes = new TextEncoder().encode(svg);
      const maxBytes = options.maxBytes ?? defaultMaxBytes;
      if (bytes.length > maxBytes) {
        return yield* new MediaError.ResourceLimitExceeded({
          backend: name,
          mediaType,
          limit: "bytes",
          value: bytes.length,
          maximum: maxBytes,
        });
      }
      yield* ready;
      return yield* Effect.acquireUseRelease(
        parse(bytes, options, render),
        (document) =>
          Effect.andThen(
            Limits.ensurePixels(outputSize(document, render), { backend: name, mediaType }),
            draw(document),
          ),
        (document) => Effect.sync(() => document.free()),
      );
    });

/**
 * Builds a renderer from the compiled {@link moduleFile}: in a Worker, import
 * the file and pass the module it gives; on Node, use `WasmNode.svgLayer`.
 * resvg loads once per process, the first time a document is rendered, from
 * the first source any renderer was given.
 */
export const make = (
  module: ModuleSource,
  options: Options = {},
): Effect.Effect<SvgRenderer["Service"], MediaError.BackendUnavailable> =>
  Effect.gen(function* () {
    const loader = yield* Effect.cached(load(module));
    if (options.eager === true) yield* loader;
    // A module that loaded at build time cannot fail later, and one that never
    // loads is a broken deployment rather than a property of the document.

    return { render: renderWith(Effect.orDie(loader), options) };
  });

/** The renderer as a layer; see {@link make}. */
export const layer = (
  module: ModuleSource,
  options?: Options,
): Layer.Layer<SvgRenderer, MediaError.BackendUnavailable> =>
  Layer.effect(SvgRenderer, make(module, options));

/** Renders `svg` with the {@link SvgRenderer} in context. */
export const render = (
  svg: string,
  options?: RenderOptions,
): Effect.Effect<Raster.RasterImage, RenderError, SvgRenderer> =>
  SvgRenderer.use((renderer) => renderer.render(svg, options));
