---
"@thomasfosterau/effect-media": minor
"@thomasfosterau/effect-media-sharp": minor
"@thomasfosterau/effect-media-cloudflare": minor
---

`Image.thumbnail` turns, shrinks and encodes an image through whichever backend is provided. sharp and Cloudflare Images do it in one step without the full-size pixels, through the new optional `ImageBackend.thumbnail`; other backends decode and resize. On Cloudflare, a thumbnail now accepts a source up to 100 megapixels rather than up to `Limits.maxPixels`, since the Worker never holds its pixels.
