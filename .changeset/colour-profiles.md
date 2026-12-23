---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-sharp": minor
"@thomasfosterau/effect-media-wasm": minor
---

The WebAssembly backend converts pixels to sRGB from the image's ICC profile, so Display P3 and Adobe RGB photos keep their colours; a profile it cannot apply, such as a CMYK one, is a `DecodeError`. It and the sharp backend also honour the Display P3 and BT.2020 colour codes of AVIF and PNG. The core adds `ImageBackend.toSrgb` for backend authors.
