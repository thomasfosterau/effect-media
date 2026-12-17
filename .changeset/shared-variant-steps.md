---
"@thomasfosterau/effect-media": patch
---

`Image.variants` plans every pipeline before it touches pixels, and runs the steps all variants start with (such as `autoOrient`) once instead of once per variant.
