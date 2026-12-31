# @thomasfosterau/effect-media

## 0.4.1

### Patch Changes

- [#124](https://github.com/thomasfosterau/effect-media/pull/124) [`7660c7e`](https://github.com/thomasfosterau/effect-media/commit/7660c7e5237af286636a3733f74fd819a1e4e668) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#126](https://github.com/thomasfosterau/effect-media/pull/126) [`406e937`](https://github.com/thomasfosterau/effect-media/commit/406e9374f0a4bdce7bf598d230f614a87c2607b8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use: the calls each module makes while loading are marked pure.

## 0.4.0

### Minor Changes

- [#111](https://github.com/thomasfosterau/effect-media/pull/111) [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** an animated GIF, WebP, PNG or AVIF now fails with `UnsupportedOperation` instead of silently losing every frame but the first. Pass `{ animated: "firstFrame" }` as the last argument of `Image.decode`, `process`, `variants` or a backend's `thumbnail` to keep the first frame. `Encoded.frameCount` counts the frames without decoding.

- [#111](https://github.com/thomasfosterau/effect-media/pull/111) [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The WebAssembly backend converts pixels to sRGB from the image's ICC profile, so Display P3 and Adobe RGB photos keep their colours; a profile it cannot apply, such as a CMYK one, is a `DecodeError`. It and the sharp backend also honour the Display P3 and BT.2020 colour codes of AVIF and PNG. The core adds `ImageBackend.toSrgb` for backend authors.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `EncodeOptions` gains `progressive` (JPEG), `effort` from 1 to 10 (WebP and AVIF) and `chromaSubsampling` (JPEG and AVIF). The sharp and WebAssembly backends honour them; the Cloudflare one, and any format without the setting, fails with an `EncodeError` that names it. `encodeWith` takes the settings a backend honours, and refuses the rest.

- [#111](https://github.com/thomasfosterau/effect-media/pull/111) [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Exif.stripLocation` keeps the images after a JPEG's primary one, such as an Ultra HDR gain map, with their own locations removed, instead of discarding them. A motion photo's video is still removed.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Image.thumbnail` turns, shrinks and encodes an image through whichever backend is provided. sharp and Cloudflare Images do it in one step without the full-size pixels, through the new optional `ImageBackend.thumbnail`; other backends decode and resize. On Cloudflare, a thumbnail now accepts a source up to 100 megapixels rather than up to `Limits.maxPixels`, since the Worker never holds its pixels.

- [#111](https://github.com/thomasfosterau/effect-media/pull/111) [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Camera RAW files (CR2, CR3, DNG, NEF, ARW) are identified as themselves (`MediaType.rawMediaType`), not as TIFF or MP4, and `Encoded.embeddedPreview` gives the largest JPEG inside one. An ISO media file with unknown brands is no longer taken for MP4.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`2317844`](https://github.com/thomasfosterau/effect-media/commit/2317844fbd9253f5a9c387dbb52c6a545fa07c03) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New `Xmp` module: reads ratings, keywords, titles, descriptions and creators, and any other text property, from an image or a sidecar file. New `CaptureTime` module: when `DateTimeOriginal` is missing it falls back to EXIF's digitized time, the XMP dates and then the GPS time, and reports which it used. `Exif` gains `digitizedTime` and `gpsTime`.

  `Exif.stripLocation` no longer returns a TIFF unchanged when its XMP holds a location: it fails with `UnsupportedOperation`, as it already did for a location in EXIF.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`200b257`](https://github.com/thomasfosterau/effect-media/commit/200b257151335f55232005f02f233b522cf63abd) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New `Video` module: reads the duration, displayed size, rotation, tracks, codecs, capture time and location of MP4, MOV, WebM and Matroska files, including browser recordings that do not declare their duration. `Video.stripLocation` removes the location from an MP4 or MOV in place, and `locationPatches` gives the changes for a file too large for memory. New `ByteSource` module: a reader of byte ranges, so that only the parts describing a video are fetched.

### Patch Changes

- [#111](https://github.com/thomasfosterau/effect-media/pull/111) [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Color.parse` fails with `ColorParseError`, rather than throwing, on a number too large to represent, such as `1e990`, and no longer takes quadratic time on long runs of spaces or digits.

## 0.3.0

### Minor Changes

- [#107](https://github.com/thomasfosterau/effect-media/pull/107) [`75d1fe6`](https://github.com/thomasfosterau/effect-media/commit/75d1fe6ac791da4d5caa2914e3072bec5565e8ec) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Render SVG to a raster with resvg: `WasmSvg.render`, `WasmSvg.layer` and `WasmNode.svgLayer` in `effect-media-wasm`, with caller-supplied fonts and no external fetches. The core adds `Raster.fromPremultiplied`.

## 0.2.0

### Minor Changes

- [#95](https://github.com/thomasfosterau/effect-media/pull/95) [`ba5ee25`](https://github.com/thomasfosterau/effect-media/commit/ba5ee2583d336993ec230cfe78c00ac1aaec33b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - AVIF and HEIF rotation and mirroring recorded in the container (`irot`, `imir`) are now read and applied everywhere:

  - `Encoded.dimensions` gives an AVIF or HEIF file's size with its container rotation applied, the size every backend decodes it to. It used to give the stored size, with the sides swapped for a quarter turn.
  - `Encoded.displayedSize` gives any image's size once turned upright, EXIF orientation included, without decoding it.
  - `Encoded.orientation` gives the EXIF orientation that `Transform.autoOrient` applies (1 for AVIF and HEIF), and `Encoded.containerOrientation` the container's rotation and mirroring as an EXIF orientation.
  - The WebAssembly backend now returns a rotated or mirrored AVIF upright, as the sharp backend does.

- [#100](https://github.com/thomasfosterau/effect-media/pull/100) [`11cef3a`](https://github.com/thomasfosterau/effect-media/commit/11cef3ab1f5c5ba0fce2c7ae07d63f625e5e4b50) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `ThumbHash`: encode an image to a placeholder of about 25 bytes, and read its pixels, a data URL, its average colour and its aspect ratio back.

### Patch Changes

- [#98](https://github.com/thomasfosterau/effect-media/pull/98) [`0fa8f2c`](https://github.com/thomasfosterau/effect-media/commit/0fa8f2cca144abd37f35b0754691838e6c1d8863) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Image.variants` applies the configured `Limits` when it plans, as `Image.process` does.

## 0.1.0

### Minor Changes

- [#2](https://github.com/thomasfosterau/effect-media/pull/2) [`d886403`](https://github.com/thomasfosterau/effect-media/commit/d886403c84e3551591f28a4264793f1d1dd723b4) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - First modules of the core package: `Geometry` (points, sizes, rectangles, affine matrices), `Color` (colour spaces, conversions, CSS parsing), `MediaType` (media types, extensions, content sniffing) and `MediaError` (the typed errors backends report).

- [#7](https://github.com/thomasfosterau/effect-media/pull/7) [`335a91f`](https://github.com/thomasfosterau/effect-media/commit/335a91fc64b4d5ae5fab864401f0561b4d735a37) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Exif`: reads EXIF metadata from JPEG, PNG, WebP, TIFF, HEIF, AVIF and JPEG XL files in plain TypeScript, with typed accessors for orientation, camera and lens, exposure, capture time and GPS location. It also edits tags, writes EXIF back into JPEG, PNG, WebP, JPEG XL, HEIF and AVIF files without re-encoding them, and strips EXIF and XMP entirely, or just the location (EXIF GPS and the location properties of XMP).

- [#5](https://github.com/thomasfosterau/effect-media/pull/5) [`7ccfd9c`](https://github.com/thomasfosterau/effect-media/commit/7ccfd9c9f58f6aea3b9a4670f7fea0c1aff10291) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Image decoding, transforms and encoding. New modules: `Raster` (decoded RGBA pixels and portable pixel operations), `Encoded` (encoded bytes with their sniffed media type), `Transform` (resize with CSS `object-fit` semantics, crop, rotate, flip, pad and auto-orient as data, planned into primitives), `ImageBackend` (the service an image engine provides) and `Image` (`decode`, `transform`, `encode`, `process` and `variants`; `decode` reads the EXIF orientation that `Transform.autoOrient` applies).

- [#62](https://github.com/thomasfosterau/effect-media/pull/62) [`8b1addb`](https://github.com/thomasfosterau/effect-media/commit/8b1addb69d7ef5023a68d04a4ebb7895015852de) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Transform.resize`, `crop` and `pad` no longer throw for a zero, fractional or out-of-range size. `Transform.plan` checks every step and fails with the new `MediaError.InvalidTransform` (with the step's index and operation), which `Image.transform` and `Image.process` report in their error channel as part of `Image.ImageError`.

- [#60](https://github.com/thomasfosterau/effect-media/pull/60) [`b58d0f1`](https://github.com/thomasfosterau/effect-media/commit/b58d0f1ce0b82f6ff6091c9305d77a47c39acfec) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Guard against decompression bombs with a pixel budget. The new `Limits` module holds `maxPixels` (50 megapixels by default; provide `Limits.Limits` to change it). `Image.decode` reads the size an image's header declares and fails with `ResourceLimitExceeded` before decoding anything too large, and checks the decoded pixels too. `Transform.plan` checks every intermediate and output against the budget, not only each side's length. The WebAssembly backend now checks headers before its codecs allocate, and the sharp backend uses the budget instead of sharp's 268-megapixel default. `Encoded.dimensions` reads an image's size from its header without decoding it (AVIF, GIF, HEIF, JPEG, PNG and WebP).

- [#66](https://github.com/thomasfosterau/effect-media/pull/66) [`afa48a8`](https://github.com/thomasfosterau/effect-media/commit/afa48a8b6a8b58370bf3ca6b66e45bf56473479c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `encodeWith` rejects a `quality` that is not a whole number from 1 to 100 with `EncodeError`, so every backend fails the same way instead of passing it to its encoder. The `effect` peer range is now `^4.2.1`, the version CI tests.

- [#64](https://github.com/thomasfosterau/effect-media/pull/64) [`5e41a02`](https://github.com/thomasfosterau/effect-media/commit/5e41a02154bba3a3642cc0ec454b778313e8a0ae) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - A `RasterImage` always holds exactly `width × height × 4` bytes. The class is no longer exported: build one with `Raster.make` (or `fill`), and test for one with the new `Raster.isRasterImage`. `Raster.crop`, `pad` and `resizeNearest` now return a `Result` and fail with `InvalidDimensions` instead of reading past the image or throwing. `make` takes ownership of the buffer it is given (it is not copied), as its doc comment now says. The sharp and WebAssembly backends build their rasters through `make`, and sharp reports output that is not RGBA as a `DecodeError` or `TransformError`.

- [#61](https://github.com/thomasfosterau/effect-media/pull/61) [`aa7aef8`](https://github.com/thomasfosterau/effect-media/commit/aa7aef86918eea1aea033d54915112a35b38e6d2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Exif.stripLocation` now reaches location it used to miss: every EXIF block and XMP packet rather than only the first (duplicates are dropped, keeping the first, edited), the IPTC-IIM location datasets in a JPEG's Photoshop APP13 segment, and images after a JPEG's primary image (MPF secondary images and maker trailers, which are removed with the MPF index). An XMP packet that binds a location namespace as the default is removed whole, as is an IPTC block it cannot read. `Exif.strip` also removes a JPEG's IPTC segment and anything after its primary image.

- [#63](https://github.com/thomasfosterau/effect-media/pull/63) [`7b7135e`](https://github.com/thomasfosterau/effect-media/commit/7b7135e63556c4345c91f18ae80827e01d71e3ae) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Backend failures are typed errors instead of defects. `ImageBackend.apply` can fail with the new `MediaError.TransformError` (now part of `Image.ImageError`), which the sharp backend reports when libvips rejects an operation. Building the WebAssembly backend can fail with the new `MediaError.BackendUnavailable`, so `WasmBackend.make`, `layer`, `layerWithModules`, `WasmNode.modules` and `WasmNode.layer` carry it in their error type; use `Layer.orDie` to keep the old behaviour. Backend authors get `ImageBackend.tryApply` and `tryLoad`.

### Patch Changes

- [#65](https://github.com/thomasfosterau/effect-media/pull/65) [`fd55283`](https://github.com/thomasfosterau/effect-media/commit/fd55283adf431e6001ecce712b348158f8a34f27) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The core pixel kernels (`Raster.rotate`, `flip`, `fill`, `pad` and `resizeNearest`, and the WebAssembly backend's operations built on them) move each pixel as one 32-bit word instead of allocating per pixel: about 10 to 20 times faster on a 12-megapixel image, with byte-identical output.

- [#74](https://github.com/thomasfosterau/effect-media/pull/74) [`2858266`](https://github.com/thomasfosterau/effect-media/commit/2858266cfd123a9e38ca250b9a8f7e0d24015aaa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Trigger the first OIDC release: the fixed group versions and publishes all three packages together.

- [#6](https://github.com/thomasfosterau/effect-media/pull/6) [`1ebe394`](https://github.com/thomasfosterau/effect-media/commit/1ebe39498618dfcc46151f984692ba5d0b70fa07) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Color.parse` accepts opaque `color(<space> r g b)` without a slash alpha, so it parses everything `Color.format` emits. A fourth space-separated value, as in `rgb(1 2 3 4)`, is now rejected rather than read as alpha.

- [#69](https://github.com/thomasfosterau/effect-media/pull/69) [`82e2274`](https://github.com/thomasfosterau/effect-media/commit/82e22747e7bc6c1e1cc437822d30a11015c984fe) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Image.variants` plans every pipeline before it touches pixels, and runs the steps all variants start with (such as `autoOrient`) once instead of once per variant.
