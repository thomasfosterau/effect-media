# effect-media

An experimental library for working with images, audio and video with [Effect](https://effect.website).

> [!CAUTION]
> Experimental and pre-1.0, largely written with Claude Code. The API will change. All four packages are on npm.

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

For just a smaller copy, `Image.thumbnail(photo, { width: 480 }, { format: "webp" })` does the same in one step, and on sharp and Cloudflare Images it never holds the full-size pixels.

Every backend gives sRGB pixels, converting from the colour profile the image carries. An animated image is refused rather than silently reduced to one frame; `Encoded.frameCount` finds one without decoding it, and `{ animated: "firstFrame" }` asks for its first frame. `Encoded.embeddedPreview` takes the JPEG out of a camera RAW file.

The core also handles metadata without decoding pixels: it reads and writes EXIF (`Exif.read`, `write`, `set`), and reads the ratings, keywords and captions that editors keep in XMP, embedded or in a sidecar file (`Xmp.read`, `fromPacket`). `CaptureTime.read` finds when a photo was taken and says which tag it came from. `Exif.strip` / `stripLocation` remove all metadata, or only the location, before an image is published.

Video files are read too, though not decoded: `Video.read` gives the duration, displayed size, tracks and codecs, and when and where an MP4, MOV, WebM or Matroska file was recorded, fetching only the parts it needs from a `ByteSource`. `Video.stripLocation` removes the location from an MP4 or MOV without re-encoding.

For a blurred preview before the real image loads, `ThumbHash` encodes an image to a placeholder of about 25 bytes — and reads its pixels, a PNG data URL, its average colour and its aspect ratio back:

```ts
import { Raster, ThumbHash } from "@thomasfosterau/effect-media";

const hash = ThumbHash.encode(raster); // Uint8Array, about 25 bytes
const placeholder = ThumbHash.toDataUrl(hash); // data:image/png;base64,…
```

A browser backend, vector graphics and drawing come next. See [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) to contribute; agents also read [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE.md)
