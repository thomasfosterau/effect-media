# @thomasfosterau/effect-media-cloudflare

## 0.4.1

### Patch Changes

- [#124](https://github.com/thomasfosterau/effect-media/pull/124) [`7660c7e`](https://github.com/thomasfosterau/effect-media/commit/7660c7e5237af286636a3733f74fd819a1e4e668) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

- [#126](https://github.com/thomasfosterau/effect-media/pull/126) [`406e937`](https://github.com/thomasfosterau/effect-media/commit/406e9374f0a4bdce7bf598d230f614a87c2607b8) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bundlers now drop the parts of the library an app doesn't use: the calls each module makes while loading are marked pure.
- Updated dependencies [[`7660c7e`](https://github.com/thomasfosterau/effect-media/commit/7660c7e5237af286636a3733f74fd819a1e4e668), [`406e937`](https://github.com/thomasfosterau/effect-media/commit/406e9374f0a4bdce7bf598d230f614a87c2607b8)]:
  - @thomasfosterau/effect-media@0.4.1

## 0.4.0

### Minor Changes

- [#111](https://github.com/thomasfosterau/effect-media/pull/111) [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** an animated GIF, WebP, PNG or AVIF now fails with `UnsupportedOperation` instead of silently losing every frame but the first. Pass `{ animated: "firstFrame" }` as the last argument of `Image.decode`, `process`, `variants` or a backend's `thumbnail` to keep the first frame. `Encoded.frameCount` counts the frames without decoding.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `EncodeOptions` gains `progressive` (JPEG), `effort` from 1 to 10 (WebP and AVIF) and `chromaSubsampling` (JPEG and AVIF). The sharp and WebAssembly backends honour them; the Cloudflare one, and any format without the setting, fails with an `EncodeError` that names it. `encodeWith` takes the settings a backend honours, and refuses the rest.

- [#112](https://github.com/thomasfosterau/effect-media/pull/112) [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `Image.thumbnail` turns, shrinks and encodes an image through whichever backend is provided. sharp and Cloudflare Images do it in one step without the full-size pixels, through the new optional `ImageBackend.thumbnail`; other backends decode and resize. On Cloudflare, a thumbnail now accepts a source up to 100 megapixels rather than up to `Limits.maxPixels`, since the Worker never holds its pixels.

### Patch Changes

- Updated dependencies [[`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa), [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`f692fd5`](https://github.com/thomasfosterau/effect-media/commit/f692fd53693f89e2d5a6b467590e36b45c4ba3fa), [`30fa060`](https://github.com/thomasfosterau/effect-media/commit/30fa060f63a6efd23d74f30bf1e94cae8d1c20b7), [`2317844`](https://github.com/thomasfosterau/effect-media/commit/2317844fbd9253f5a9c387dbb52c6a545fa07c03), [`200b257`](https://github.com/thomasfosterau/effect-media/commit/200b257151335f55232005f02f233b522cf63abd)]:
  - @thomasfosterau/effect-media@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`75d1fe6`](https://github.com/thomasfosterau/effect-media/commit/75d1fe6ac791da4d5caa2914e3072bec5565e8ec)]:
  - @thomasfosterau/effect-media@0.3.0

## 0.2.0

### Minor Changes

- [#81](https://github.com/thomasfosterau/effect-media/pull/81) [`a023c31`](https://github.com/thomasfosterau/effect-media/commit/a023c31897cf177070311f06b44615da7ac77aa5) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New package: an image backend on Cloudflare Images, through a Worker's Images binding (`CloudflareImagesBackend.layer(env.IMAGES)`), and `CloudflareImagesBackend.thumbnail`, which turns, shrinks and encodes an image in one Cloudflare transformation.

### Patch Changes

- Updated dependencies [[`ba5ee25`](https://github.com/thomasfosterau/effect-media/commit/ba5ee2583d336993ec230cfe78c00ac1aaec33b7), [`11cef3a`](https://github.com/thomasfosterau/effect-media/commit/11cef3ab1f5c5ba0fce2c7ae07d63f625e5e4b50), [`0fa8f2c`](https://github.com/thomasfosterau/effect-media/commit/0fa8f2cca144abd37f35b0754691838e6c1d8863)]:
  - @thomasfosterau/effect-media@0.2.0
