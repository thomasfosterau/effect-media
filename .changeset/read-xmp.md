---
"@thomasfosterau/effect-media": minor
---

New `Xmp` module: reads ratings, keywords, titles, descriptions and creators, and any other text property, from an image or a sidecar file. New `CaptureTime` module: when `DateTimeOriginal` is missing it falls back to EXIF's digitized time, the XMP dates and then the GPS time, and reports which it used. `Exif` gains `digitizedTime` and `gpsTime`.

`Exif.stripLocation` no longer returns a TIFF unchanged when its XMP holds a location: it fails with `UnsupportedOperation`, as it already did for a location in EXIF.
