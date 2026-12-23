---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-sharp": minor
"@thomasfosterau/effect-media-cloudflare": minor
"@thomasfosterau/effect-media-wasm": minor
---

**Breaking:** an animated GIF, WebP, PNG or AVIF now fails with `UnsupportedOperation` instead of silently losing every frame but the first. Pass `{ animated: "firstFrame" }` as the last argument of `Image.decode`, `process`, `variants` or a backend's `thumbnail` to keep the first frame. `Encoded.frameCount` counts the frames without decoding.
