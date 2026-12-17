---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-sharp": minor
"@thomasfosterau/effect-media-wasm": minor
---

`encodeWith` rejects a `quality` that is not a whole number from 1 to 100 with `EncodeError`, so every backend fails the same way instead of passing it to its encoder. The `effect` peer range is now `^4.2.1`, the version CI tests.
