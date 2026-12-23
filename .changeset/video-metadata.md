---
"@thomasfosterau/effect-media": minor
---

New `Video` module: reads the duration, displayed size, rotation, tracks, codecs, capture time and location of MP4, MOV, WebM and Matroska files, including browser recordings that do not declare their duration. `Video.stripLocation` removes the location from an MP4 or MOV in place, and `locationPatches` gives the changes for a file too large for memory. New `ByteSource` module: a reader of byte ranges, so that only the parts describing a video are fetched.
