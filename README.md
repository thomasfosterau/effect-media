# effect-media

An experimental library for working with images, audio and video with [Effect](https://effect.website).

> [!CAUTION]
> Experimental and pre-1.0, largely written with Claude Code. The API will change. Version 0.1.0 of `effect-media`, `effect-media-sharp` and `effect-media-wasm` is on npm; `effect-media-cloudflare` is not published yet.

It decodes, transforms and encodes images through interchangeable backends, which all pass the same [conformance suite](packages/conformance):

| Package                                                                       | What it is                                                                                                     |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [`@thomasfosterau/effect-media`](packages/effect-media)                       | The core: data types, transforms as data, and the `ImageBackend` service                                       |
| [`@thomasfosterau/effect-media-sharp`](packages/effect-media-sharp)           | A backend on [sharp](https://sharp.pixelplumbing.com) (libvips), for Node, Bun and Deno                        |
| [`@thomasfosterau/effect-media-wasm`](packages/effect-media-wasm)             | A backend on WebAssembly codecs ([jSquash](https://github.com/jamsinclair/jSquash)), for every runtime         |
| [`@thomasfosterau/effect-media-cloudflare`](packages/effect-media-cloudflare) | A backend on [Cloudflare Images](https://developers.cloudflare.com/images/), through a Worker's Images binding |

```ts
import { Image, Transform } from "@thomasfosterau/effect-media";
import { SharpBackend } from "@thomasfosterau/effect-media-sharp";
import { Effect } from "effect";

// A 480px-wide WebP thumbnail, turned upright first.
const thumbnail = (photo: Uint8Array) =>
  Image.process(photo, [Transform.autoOrient(), Transform.resize({ width: 480 })], {
    format: "webp",
  }).pipe(Effect.provide(SharpBackend.layer));
```

The core also handles metadata without decoding pixels: it reads and writes EXIF (`Exif.read`, `write`, `set`), and for XMP it only edits or removes what is already there. `Exif.strip` / `stripLocation` remove all metadata, or only the location, before an image is published.

For a blurred preview before the real image loads, `ThumbHash` encodes an image to a placeholder of about 25 bytes — and reads its pixels, a PNG data URL, its average colour and its aspect ratio back:

```ts
import { Raster, ThumbHash } from "@thomasfosterau/effect-media";

const hash = ThumbHash.encode(raster); // Uint8Array, about 25 bytes
const placeholder = ThumbHash.toDataUrl(hash); // data:image/png;base64,…
```

A browser backend, vector graphics and drawing come next. See [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) to contribute; agents also read [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE.md)
