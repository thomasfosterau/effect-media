---
"@thomasfosterau/effect-media": patch
---

The core pixel kernels (`Raster.rotate`, `flip`, `fill`, `pad` and `resizeNearest`, and the WebAssembly backend's operations built on them) move each pixel as one 32-bit word instead of allocating per pixel: about 10 to 20 times faster on a 12-megapixel image, with byte-identical output.
