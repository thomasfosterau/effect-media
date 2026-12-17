---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-sharp": minor
"@thomasfosterau/effect-media-wasm": minor
---

Backend failures are typed errors instead of defects. `ImageBackend.apply` can fail with the new `MediaError.TransformError` (now part of `Image.ImageError`), which the sharp backend reports when libvips rejects an operation. Building the WebAssembly backend can fail with the new `MediaError.BackendUnavailable`, so `WasmBackend.make`, `layer`, `layerWithModules`, `WasmNode.modules` and `WasmNode.layer` carry it in their error type; use `Layer.orDie` to keep the old behaviour. Backend authors get `ImageBackend.tryApply` and `tryLoad`.
