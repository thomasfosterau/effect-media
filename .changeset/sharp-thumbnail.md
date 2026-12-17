---
"@thomasfosterau/effect-media-sharp": minor
---

Add `SharpBackend.thumbnail`, which decodes, turns upright and shrinks in one sharp pipeline so libvips can shrink while decoding. It is opt-in: its pixels differ slightly from `Image.process` and other backends. The declared image size is still checked before decoding.
