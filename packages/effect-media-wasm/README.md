# @thomasfosterau/effect-media-wasm

An [effect-media](../../README.md) image backend on WebAssembly codecs from [jSquash](https://github.com/jamsinclair/jSquash) (MozJPEG, the Squoosh PNG codec, libwebp, libavif) and Squoosh's resampler. It has no native code, so it runs wherever WebAssembly does. It reads and writes JPEG, PNG, WebP and AVIF.

Each codec needs its `.wasm` file, and how it gets one depends on the runtime:

| Runtime                           | Layer                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| Browsers, Deno, bundlers          | `WasmBackend.layer`: each codec fetches the file beside its own module                           |
| Node and Bun                      | `WasmNode.layer` from `@thomasfosterau/effect-media-wasm/WasmNode`: the files are read from disk |
| Cloudflare Workers, anything else | `WasmBackend.layerWithModules(modules)` with modules you compile or import (see `moduleFiles`)   |

Each codec loads the first time an image needs it, so an app that only reads JPEG and writes WebP never loads AVIF. Pass `{ eager: true }` to `WasmBackend.make` or `layerWithModules` (or use `WasmNode.layerEager`) to load them all while the layer builds, so a codec that cannot load fails the layer instead of the first request that needs it.

```ts
import { Image, Transform } from "@thomasfosterau/effect-media";
import * as WasmNode from "@thomasfosterau/effect-media-wasm/WasmNode";
import { Effect } from "effect";

const program = Image.process(bytes, [Transform.resize({ width: 640 })], { format: "webp" }).pipe(
  Effect.provide(WasmNode.layer),
);
```

Its results match the sharp backend within the tolerances of the shared conformance suite; exact operations (crop, rotate, flip, pad) match byte for byte.

## SVG

`WasmSvg` renders SVG documents to rasters with [resvg](https://github.com/linebender/resvg), which any backend can then encode. Text is drawn with the fonts you pass, since a Worker has no system fonts, and nothing outside the document is fetched: an `<image>` with a remote `href` is left out. Documents over `maxBytes` (1 MiB by default) and output over the pixel limit in `Limits.Limits` fail before rendering.

```ts
import * as WasmSvg from "@thomasfosterau/effect-media-wasm/WasmSvg";
import resvg from "@resvg/resvg-wasm/index_bg.wasm"; // in a Worker: a compiled module

const card = WasmSvg.render(svg, { width: 1200 }).pipe(
  Effect.provide(WasmSvg.layer(resvg, { fonts: [regular, bold] })),
);
```

On Node, use `WasmNode.svgLayer({ fonts })`. resvg loads once per process, the first time a document is rendered.

**Cost.** The resvg module is 2.5 MB (0.95 MB gzipped), which counts towards a Worker's script size. A Worker compiles an imported module at startup; on Node, compiling it took 11 ms and instantiating it 20 ms. In workerd, the first 1200×630 card with two 80 KB fonts took about 65 ms including the load, and later cards about 15 ms each, PNG encoding included.
