---
"@thomasfosterau/effect-media-wasm": patch
---

Stop copying every frame twice: a decoded image now owns the decoder's buffer, and an encode copies the raster only when it is a view into a larger buffer. A 12-megapixel decode and encode saves two 46 MiB copies.
