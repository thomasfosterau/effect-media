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

const compile = (
  specifier: string,
): Effect.Effect<WebAssembly.Module, MediaError.BackendUnavailable> =>
  tryLoad("wasm", async () =>
    WebAssembly.compile(await readFile(new URL(import.meta.resolve(specifier)))),
  );

/** Compiles every codec module from the installed jSquash packages. */
export const modules: Effect.Effect<WasmBackend.Modules, MediaError.BackendUnavailable> =
  Effect.all(Record.map(WasmBackend.moduleFiles, compile), {
    concurrency: "unbounded",
  });

/** The WebAssembly backend, with its codecs read from `node_modules`. */
export const layer: Layer.Layer<ImageBackend, MediaError.BackendUnavailable> = Layer.unwrap(
  Effect.map(modules, WasmBackend.layerWithModules),
);
