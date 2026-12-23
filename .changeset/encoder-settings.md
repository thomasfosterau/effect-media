---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-sharp": minor
"@thomasfosterau/effect-media-cloudflare": minor
"@thomasfosterau/effect-media-wasm": minor
---

`EncodeOptions` gains `progressive` (JPEG), `effort` from 1 to 10 (WebP and AVIF) and `chromaSubsampling` (JPEG and AVIF). The sharp and WebAssembly backends honour them; the Cloudflare one, and any format without the setting, fails with an `EncodeError` that names it. `encodeWith` takes the settings a backend honours, and refuses the rest.
