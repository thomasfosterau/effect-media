---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-wasm": patch
---

AVIF and HEIF rotation and mirroring recorded in the container (`irot`, `imir`) are now read and applied everywhere:

- `Encoded.dimensions` gives an AVIF or HEIF file's size with its container rotation applied, the size every backend decodes it to. It used to give the stored size, with the sides swapped for a quarter turn.
- `Encoded.displayedSize` gives any image's size once turned upright, EXIF orientation included, without decoding it.
- `Encoded.orientation` gives the EXIF orientation that `Transform.autoOrient` applies (1 for AVIF and HEIF), and `Encoded.containerOrientation` the container's rotation and mirroring as an EXIF orientation.
- The WebAssembly backend now returns a rotated or mirrored AVIF upright, as the sharp backend does.
