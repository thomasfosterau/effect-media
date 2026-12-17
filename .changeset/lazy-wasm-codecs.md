---
"@thomasfosterau/effect-media-wasm": minor
---

Load each WebAssembly codec the first time an image needs it instead of all eight while the layer builds, which saves about 30 MiB and 155 ms at start-up when only one or two are used. `make` and `layerWithModules` take `{ eager: true }` to keep loading everything up front (a codec that cannot load then fails the layer with `BackendUnavailable`); without it, a codec that cannot load is a defect at its first use. `make` and `layerWithModules` also accept a function that compiles a codec's module on demand, and `WasmNode.layer` now uses one, with `WasmNode.layerEager` for the old behaviour.
