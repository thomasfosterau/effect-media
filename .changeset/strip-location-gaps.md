---
"@thomasfosterau/effect-media": minor
---

`Exif.stripLocation` now reaches location it used to miss: every EXIF block and XMP packet rather than only the first (duplicates are dropped, keeping the first, edited), the IPTC-IIM location datasets in a JPEG's Photoshop APP13 segment, and images after a JPEG's primary image (MPF secondary images and maker trailers, which are removed with the MPF index). An XMP packet that binds a location namespace as the default is removed whole, as is an IPTC block it cannot read. `Exif.strip` also removes a JPEG's IPTC segment and anything after its primary image.
