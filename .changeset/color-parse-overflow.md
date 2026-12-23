---
"@thomasfosterau/effect-media": patch
---

`Color.parse` fails with `ColorParseError`, rather than throwing, on a number too large to represent, such as `1e990`, and no longer takes quadratic time on long runs of spaces or digits.
