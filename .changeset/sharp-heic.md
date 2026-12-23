---
"@thomasfosterau/effect-media-sharp": minor
---

The sharp backend decodes HEIC where libvips has an HEVC decoder. sharp's prebuilt binaries do not, and still fail with `UnsupportedFormat`.
