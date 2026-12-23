---
"@thomasfosterau/effect-media": minor
---

Camera RAW files (CR2, CR3, DNG, NEF, ARW) are identified as themselves (`MediaType.rawMediaType`), not as TIFF or MP4, and `Encoded.embeddedPreview` gives the largest JPEG inside one. An ISO media file with unknown brands is no longer taken for MP4.
