/**
 * ThumbHash: a compact (~25 byte) placeholder for an image, so a page can show
 * a blurred version before the real image loads. Encodes a raster to a hash
 * and reads the pixels, a PNG data URL, the average colour and the aspect
 * ratio back out of one.
 *
 * Ported from the reference implementation by Evan Wallace
 * (https://github.com/evanw/thumbhash), MIT License.
 * Copyright (c) 2021 Evan Wallace
 */
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Color from "./Color.ts";
import * as Kernels from "./internal/kernels.ts";
import * as Png from "./internal/png.ts";
import { DecodeError } from "./MediaError.ts";
import { make as makeRaster, type RasterImage } from "./Raster.ts";

// The algorithm takes an image of at most 100x100 pixels.
const maxSide = 100;

const backend = "thumbhash";

const fail = (reason: string): Result.Result<never, DecodeError> =>
  Result.fail(new DecodeError({ backend, reason }));

/**
 * Encodes a raster to a ThumbHash. Images larger than 100x100 are scaled down
 * first, keeping their proportions, by averaging the pixels that fall into
 * each smaller one.
 */
export const encode = (raster: RasterImage): Uint8Array => {
  const { width, height, data } = raster;
  if (width <= maxSide && height <= maxSide) {
    return Kernels.thumbHashEncode(data, width, height);
  }
  const scale = maxSide / Math.max(width, height);
  const scaledWidth = Math.max(1, Math.round(width * scale));
  const scaledHeight = Math.max(1, Math.round(height * scale));
  return Kernels.thumbHashEncode(
    Kernels.resizeAverage(data, width, height, scaledWidth, scaledHeight),
    scaledWidth,
    scaledHeight,
  );
};

// The hash must hold the header, and then every byte its header describes.
const fullHash = (hash: Uint8Array): Result.Result<Uint8Array, DecodeError> =>
  hash.length >= 5 && hash.length >= Kernels.thumbHashSize(hash)
    ? Result.succeed(hash)
    : fail(
        `hash is ${hash.length} bytes, but its header describes ${Math.max(5, Kernels.thumbHashSize(hash))}`,
      );

/** Decodes a hash to a small raster (at most 32x32) of the placeholder image. */
export const decode = (hash: Uint8Array): Result.Result<RasterImage, DecodeError> =>
  Result.flatMap(fullHash(hash), (valid) => {
    const { width, height, data } = Kernels.thumbHashDecode(valid);
    return Result.mapError(
      makeRaster(width, height, data, backend),
      () => new DecodeError({ backend, reason: "hash decodes to an invalid image size" }),
    );
  });

/** Decodes a hash to a PNG data URL, for use directly as an image source in a page. */
export const toDataUrl = (hash: Uint8Array): Result.Result<string, DecodeError> =>
  Result.map(decode(hash), (raster) => {
    const png = Png.encodePng(raster.width, raster.height, raster.data);
    return `data:image/png;base64,${Base64.encode(png)}`;
  });

/** The average colour of the original image. */
export const averageColor = (hash: Uint8Array): Result.Result<Color.Color, DecodeError> => {
  // The header is three bytes, plus the alpha constants byte when present.
  const hasAlpha = hash.length >= 3 && (hash[2] ?? 0) & 0x80;
  const needed = hasAlpha ? 6 : 3;
  return hash.length >= needed
    ? Result.succeed(Color.srgb(...Kernels.thumbHashAverage(hash)))
    : fail(`hash is ${hash.length} bytes, but its header describes ${needed}`);
};

/** The approximate aspect ratio (width / height) of the original image. */
export const aspectRatio = (hash: Uint8Array): Result.Result<number, DecodeError> => {
  if (hash.length < 5) {
    return fail(`hash is ${hash.length} bytes, but its header is 5`);
  }
  const ratio = Kernels.thumbHashAspectRatio(hash);
  return Number.isFinite(ratio) && ratio > 0
    ? Result.succeed(ratio)
    : fail("hash header stores a zero image dimension");
};
