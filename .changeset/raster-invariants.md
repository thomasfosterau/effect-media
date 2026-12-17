---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-sharp": patch
"@thomasfosterau/effect-media-wasm": patch
---

A `RasterImage` always holds exactly `width × height × 4` bytes. The class is no longer exported: build one with `Raster.make` (or `fill`), and test for one with the new `Raster.isRasterImage`. `Raster.crop`, `pad` and `resizeNearest` now return a `Result` and fail with `InvalidDimensions` instead of reading past the image or throwing. `make` takes ownership of the buffer it is given (it is not copied), as its doc comment now says. The sharp and WebAssembly backends build their rasters through `make`, and sharp reports output that is not RGBA as a `DecodeError` or `TransformError`.
