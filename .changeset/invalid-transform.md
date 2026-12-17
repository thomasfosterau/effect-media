---
"@thomasfosterau/effect-media": minor
---

`Transform.resize`, `crop` and `pad` no longer throw for a zero, fractional or out-of-range size. `Transform.plan` checks every step and fails with the new `MediaError.InvalidTransform` (with the step's index and operation), which `Image.transform` and `Image.process` report in their error channel as part of `Image.ImageError`.
