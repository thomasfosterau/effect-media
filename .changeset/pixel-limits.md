---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-sharp": minor
"@thomasfosterau/effect-media-wasm": minor
---

Guard against decompression bombs with a pixel budget. The new `Limits` module holds `maxPixels` (50 megapixels by default; provide `Limits.Limits` to change it). `Image.decode` reads the size an image's header declares and fails with `ResourceLimitExceeded` before decoding anything too large, and checks the decoded pixels too. `Transform.plan` checks every intermediate and output against the budget, not only each side's length. The WebAssembly backend now checks headers before its codecs allocate, and the sharp backend uses the budget instead of sharp's 268-megapixel default. `Encoded.dimensions` reads an image's size from its header without decoding it (AVIF, GIF, HEIF, JPEG, PNG and WebP).
