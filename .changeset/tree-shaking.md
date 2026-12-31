---
"@thomasfosterau/effect-media-cloudflare": patch
"@thomasfosterau/effect-media-sharp": patch
"@thomasfosterau/effect-media-wasm": patch
"@thomasfosterau/effect-media": patch
---

Bundlers now drop the parts of the library an app doesn't use: the calls each module makes while loading are marked pure.
