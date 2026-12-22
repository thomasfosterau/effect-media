/**
 * The WebAssembly backend on Node, Bun and Deno's Node compatibility, where the
 * codecs cannot fetch their own `.wasm` files: they are read from disk instead.
 */
import { type ImageBackend, tryLoad } from "@thomasfosterau/effect-media/ImageBackend";
import type * as MediaError from "@thomasfosterau/effect-media/MediaError";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import { readFile } from "node:fs/promises";
import * as WasmBackend from "./WasmBackend.ts";
import * as WasmSvg from "./WasmSvg.ts";

/** Compiles a `.wasm` file from an installed package, named by its specifier. */
export const compileFile = async (specifier: string): Promise<WebAssembly.Module> =>
  WebAssembly.compile(await readFile(new URL(import.meta.resolve(specifier))));

const compile = (
  specifier: string,
): Effect.Effect<WebAssembly.Module, MediaError.BackendUnavailable> =>
  tryLoad("wasm", async () => compileFile(specifier));

/** Compiles every codec module from the installed jSquash packages. */
export const modules: Effect.Effect<WasmBackend.Modules, MediaError.BackendUnavailable> =
  Effect.all(Record.map(WasmBackend.moduleFiles, compile), {
    concurrency: "unbounded",
  });

/**
 * The WebAssembly backend, with each codec read from `node_modules` and
 * compiled the first time an image needs it.
 */
export const layer: Layer.Layer<ImageBackend, MediaError.BackendUnavailable> =
  WasmBackend.layerWithModules((codec) => compileFile(WasmBackend.moduleFiles[codec]));

/** {@link layer}, compiling and loading every codec while the layer builds. */
export const layerEager: Layer.Layer<ImageBackend, MediaError.BackendUnavailable> =
  WasmBackend.layerWithModules((codec) => compileFile(WasmBackend.moduleFiles[codec]), {
    eager: true,
  });

/** The SVG renderer, with resvg read from `node_modules` and compiled on first use. */
export const svgLayer = (
  options?: WasmSvg.Options,
): Layer.Layer<WasmSvg.SvgRenderer, MediaError.BackendUnavailable> =>
  WasmSvg.layer(async () => compileFile(WasmSvg.moduleFile), options);
