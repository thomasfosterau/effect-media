# @thomasfosterau/effect-media-sharp

## 0.4.1

### Patch Changes

- [#124](https://github.com/thomasfosterau/effect-media/pull/124) [`7660c7e`](https://github.com/thomasfosterau/effect-media/commit/7660c7e5237af286636a3733f74fd819a1e4e668) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#126](https://github.com/thomasfosterau/effect-media/pull/126) [`406e937`](https://github.com/thomasfosterau/effect-media/commit/406e9374f0a4bdce7bf598d230f614a87c2607b8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use: the calls each module makes while loading are marked pure.
- Updated dependencies [[`7660c7e`](https://github.com/thomasfosterau/effect-media/commit/7660c7e5237af286636a3733f74fd819a1e4e668), [`406e937`](https://github.com/thomasfosterau/effect-media/commit/406e9374f0a4bdce7bf598d230f614a87c2607b8)]:
  - @thomasfosterau/effect-media@0.4.1

## 0.4.0

### Minor Changes

- [#111](https://github.com/thomasfosterau/effect-media/pull/111) [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** an animated GIF, WebP, PNG or AVIF now fails with `UnsupportedOperation` instead of silently losing every frame but the first. Pass `{ animated: "firstFrame" }` as the last argument of `Image.decode`, `process`, `variants` or a backend's `thumbnail` to keep the first frame. `Encoded.frameCount` counts the frames without decoding.

- [#111](https://github.com/thomasfosterau/effect-media/pull/111) [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The WebAssembly backend converts pixels to sRGB from the image's ICC profile, so Display P3 and Adobe RGB photos keep their colours; a profile it cannot apply, such as a CMYK one, is a `DecodeError`. It and the sharp backend also honour the Display P3 and BT.2020 colour codes of AVIF and PNG. The core adds `ImageBackend.toSrgb` for backend authors.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `EncodeOptions` gains `progressive` (JPEG), `effort` from 1 to 10 (WebP and AVIF) and `chromaSubsampling` (JPEG and AVIF). The sharp and WebAssembly backends honour them; the Cloudflare one, and any format without the setting, fails with an `EncodeError` that names it. `encodeWith` takes the settings a backend honours, and refuses the rest.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Image.thumbnail` turns, shrinks and encodes an image through whichever backend is provided. sharp and Cloudflare Images do it in one step without the full-size pixels, through the new optional `ImageBackend.thumbnail`; other backends decode and resize. On Cloudflare, a thumbnail now accepts a source up to 100 megapixels rather than up to `Limits.maxPixels`, since the Worker never holds its pixels.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The sharp backend decodes HEIC where libvips has an HEVC decoder. sharp's prebuilt binaries do not, and still fail with `UnsupportedFormat`.

### Patch Changes

- Updated dependencies [[`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa), [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa), [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`2317844`](https://github.com/thomasfosterau/effect-media/commit/2317844fbd9253f5a9c387dbb52c6a545fa07c03), [`200b257`](https://github.com/thomasfosterau/effect-media/commit/200b257151335f55232005f02f233b522cf63abd)]:
  - @thomasfosterau/effect-media@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`75d1fe6`](https://github.com/thomasfosterau/effect-media/commit/75d1fe6ac791da4d5caa2914e3072bec5565e8ec)]:
  - @thomasfosterau/effect-media@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [[`ba5ee25`](https://github.com/thomasfosterau/effect-media/commit/ba5ee2583d336993ec230cfe78c00ac1aaec33b7), [`11cef3a`](https://github.com/thomasfosterau/effect-media/commit/11cef3ab1f5c5ba0fce2c7ae07d63f625e5e4b50), [`0fa8f2c`](https://github.com/thomasfosterau/effect-media/commit/0fa8f2cca144abd37f35b0754691838e6c1d8863)]:
  - @thomasfosterau/effect-media@0.2.0

## 0.1.0

### Minor Changes

- [#60](https://github.com/thomasfosterau/effect-media/pull/60) [`b58d0f1`](https://github.com/thomasfosterau/effect-media/commit/b58d0f1ce0b82f6ff6091c9305d77a47c39acfec) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Guard against decompression bombs with a pixel budget. The new `Limits` module holds `maxPixels` (50 megapixels by default; provide `Limits.Limits` to change it). `Image.decode` reads the size an image's header declares and fails with `ResourceLimitExceeded` before decoding anything too large, and checks the decoded pixels too. `Transform.plan` checks every intermediate and output against the budget, not only each side's length. The WebAssembly backend now checks headers before its codecs allocate, and the sharp backend uses the budget instead of sharp's 268-megapixel default. `Encoded.dimensions` reads an image's size from its header without decoding it (AVIF, GIF, HEIF, JPEG, PNG and WebP).

- [#66](https://github.com/thomasfosterau/effect-media/pull/66) [`afa48a8`](https://github.com/thomasfosterau/effect-media/commit/afa48a8b6a8b58370bf3ca6b66e45bf56473479c) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `encodeWith` rejects a `quality` that is not a whole number from 1 to 100 with `EncodeError`, so every backend fails the same way instead of passing it to its encoder. The `effect` peer range is now `^4.2.1`, the version CI tests.

- [#5](https://github.com/thomasfosterau/effect-media/pull/5) [`7ccfd9c`](https://github.com/thomasfosterau/effect-media/commit/7ccfd9c9f58f6aea3b9a4670f7fea0c1aff10291) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - First release: an `ImageBackend` on sharp (libvips) that reads JPEG, PNG, WebP, AVIF, GIF, TIFF and SVG, and writes all but SVG.

- [#70](https://github.com/thomasfosterau/effect-media/pull/70) [`3da0efc`](https://github.com/thomasfosterau/effect-media/commit/3da0efc62242a57d43f55937b97e3bbe07adb419) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add `SharpBackend.thumbnail`, which decodes, turns upright and shrinks in one sharp pipeline so libvips can shrink while decoding. It is opt-in: its pixels differ slightly from `Image.process` and other backends. The declared image size is still checked before decoding.

- [#63](https://github.com/thomasfosterau/effect-media/pull/63) [`7b7135e`](https://github.com/thomasfosterau/effect-media/commit/7b7135e63556c4345c91f18ae80827e01d71e3ae) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Backend failures are typed errors instead of defects. `ImageBackend.apply` can fail with the new `MediaError.TransformError` (now part of `Image.ImageError`), which the sharp backend reports when libvips rejects an operation. Building the WebAssembly backend can fail with the new `MediaError.BackendUnavailable`, so `WasmBackend.make`, `layer`, `layerWithModules`, `WasmNode.modules` and `WasmNode.layer` carry it in their error type; use `Layer.orDie` to keep the old behaviour. Backend authors get `ImageBackend.tryApply` and `tryLoad`.

### Patch Changes

- [#64](https://github.com/thomasfosterau/effect-media/pull/64) [`5e41a02`](https://github.com/thomasfosterau/effect-media/commit/5e41a02154bba3a3642cc0ec454b778313e8a0ae) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - A `RasterImage` always holds exactly `width × height × 4` bytes. The class is no longer exported: build one with `Raster.make` (or `fill`), and test for one with the new `Raster.isRasterImage`. `Raster.crop`, `pad` and `resizeNearest` now return a `Result` and fail with `InvalidDimensions` instead of reading past the image or throwing. `make` takes ownership of the buffer it is given (it is not copied), as its doc comment now says. The sharp and WebAssembly backends build their rasters through `make`, and sharp reports output that is not RGBA as a `DecodeError` or `TransformError`.
- Updated dependencies [[`d886403`](https://github.com/thomasfosterau/effect-media/commit/d886403c84e3551591f28a4264793f1d1dd723b4), [`335a91f`](https://github.com/thomasfosterau/effect-media/commit/335a91fc64b4d5ae5fab864401f0561b4d735a37), [`fd55283`](https://github.com/thomasfosterau/effect-media/commit/fd55283adf431e6001ecce712b348158f8a34f27), [`7ccfd9c`](https://github.com/thomasfosterau/effect-media/commit/7ccfd9c9f58f6aea3b9a4670f7fea0c1aff10291), [`8b1addb`](https://github.com/thomasfosterau/effect-media/commit/8b1addb69d7ef5023a68d04a4ebb7895015852de), [`2858266`](https://github.com/thomasfosterau/effect-media/commit/2858266cfd123a9e38ca250b9a8f7e0d24015aaa), [`1ebe394`](https://github.com/thomasfosterau/effect-media/commit/1ebe39498618dfcc46151f984692ba5d0b70fa07), [`b58d0f1`](https://github.com/thomasfosterau/effect-media/commit/b58d0f1ce0b82f6ff6091c9305d77a47c39acfec), [`afa48a8`](https://github.com/thomasfosterau/effect-media/commit/afa48a8b6a8b58370bf3ca6b66e45bf56473479c), [`5e41a02`](https://github.com/thomasfosterau/effect-media/commit/5e41a02154bba3a3642cc0ec454b778313e8a0ae), [`82e2274`](https://github.com/thomasfosterau/effect-media/commit/82e22747e7bc6c1e1cc437822d30a11015c984fe), [`aa7aef8`](https://github.com/thomasfosterau/effect-media/commit/aa7aef86918eea1aea033d54915112a35b38e6d2), [`7b7135e`](https://github.com/thomasfosterau/effect-media/commit/7b7135e63556c4345c91f18ae80827e01d71e3ae)]:
  - @thomasfosterau/effect-media@0.1.0
