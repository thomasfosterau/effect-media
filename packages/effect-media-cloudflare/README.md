# @thomasfosterau/effect-media-cloudflare

An [effect-media](../../README.md) image backend on [Cloudflare Images](https://developers.cloudflare.com/images/), through a Worker's [Images binding](https://developers.cloudflare.com/images/optimization/transformations/bindings/). Cloudflare decodes, resamples and encodes, so a Worker gets AVIF, WebP and JPEG without shipping any codecs. It reads JPEG, PNG, WebP, AVIF, GIF and HEIF, and writes JPEG, PNG, WebP, AVIF and GIF.

```ts
import { Image, Transform } from "@thomasfosterau/effect-media";
import { CloudflareImagesBackend } from "@thomasfosterau/effect-media-cloudflare";
import { Effect } from "effect";

// In a Worker with `"images": { "binding": "IMAGES" }` in its Wrangler config.
const program = Image.process(bytes, [Transform.resize({ width: 640 })], { format: "avif" }).pipe(
  Effect.provide(CloudflareImagesBackend.layer(env.IMAGES)),
);
```

Crops, turns, flips and padding run in the core, exactly and without a billed transformation. Resampling goes to Cloudflare, which picks its own filter whatever `kernel` asks for (nearest neighbour stays in the core). Pixels travel to Cloudflare as PNG, so a pipeline with several resamples makes several round trips.

For the common job, `Image.thumbnail(bytes, { width: 640 }, { format: "avif" })` turns, shrinks and encodes an image in one transformation, without the pixels reaching the Worker. Use it where a Worker's 128 MB of memory is tight: it takes a source up to Cloudflare's own 100 megapixels, whatever `Limits` allow the Worker to decode.

Cloudflare's own limits apply on top of `Limits`: 20 MB of input, and AVIF output up to 1,200 pixels on its longest side. AVIF can't be encoded losslessly, and the `progressive`, `effort` and `chromaSubsampling` options are refused, since the binding has no such settings.
