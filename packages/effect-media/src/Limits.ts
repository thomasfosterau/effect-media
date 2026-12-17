/**
 * Resource limits that guard against decompression bombs and oversized
 * requests. Every backend honours them through `Image`.
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ResourceLimitExceeded } from "./MediaError.ts";

/** The limits in force. */
export interface Limits {
  /**
   * The most pixels any one image may hold: a decoded input, an intermediate
   * of a pipeline, or an output. Each pixel takes 4 bytes, and some steps hold
   * two images at once.
   */
  readonly maxPixels: number;
}

/**
 * 50 megapixels: room for most camera photos, at 200 MB of RGBA. Lower it
 * where memory is tight; a Cloudflare Worker has 128 MB in all, so about 8
 * megapixels is a safe ceiling there.
 */
export const defaultMaxPixels = 50_000_000;

/**
 * The limits for the current fiber, {@link defaultMaxPixels} unless provided:
 * `Effect.provideService(Limits.Limits, { maxPixels: 8_000_000 })`.
 */
export const Limits = Context.Reference<Limits>("@thomasfosterau/effect-media/Limits", {
  defaultValue: () => ({ maxPixels: defaultMaxPixels }),
});

/**
 * The `ResourceLimitExceeded` error for an image of this size, or `None` when
 * it is within `limits`.
 */
export const checkPixels = (
  limits: Limits,
  size: { readonly width: number; readonly height: number },
  context: { readonly backend: string; readonly mediaType?: string },
): Option.Option<ResourceLimitExceeded> => {
  const pixels = size.width * size.height;
  return pixels > limits.maxPixels
    ? Option.some(
        new ResourceLimitExceeded({
          ...context,
          limit: "pixels",
          value: pixels,
          maximum: limits.maxPixels,
        }),
      )
    : Option.none();
};

/** Fails with `ResourceLimitExceeded` when an image of this size is over the current limits. */
export const ensurePixels = (
  size: { readonly width: number; readonly height: number },
  context: { readonly backend: string; readonly mediaType?: string },
): Effect.Effect<void, ResourceLimitExceeded> =>
  Effect.gen(function* () {
    const exceeded = checkPixels(yield* Limits, size, context);
    if (Option.isSome(exceeded)) {
      return yield* exceeded.value;
    }
  });
