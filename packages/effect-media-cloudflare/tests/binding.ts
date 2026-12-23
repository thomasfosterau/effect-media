/**
 * A stand-in for a Worker's Images binding, on sharp, so the backend runs in
 * Node. Like Cloudflare, it turns images upright as it reads them, and encodes
 * WebP losslessly at quality 100. It records the transformations it is asked
 * for.
 */
import { assert } from "@effect/vitest";
import sharp, { type Sharp } from "sharp";
import type {
  ImagesBinding,
  ImageTransformer,
  OutputFormat,
  TransformOptions,
} from "../src/CloudflareImagesBackend.ts";

const bytesOf = async (stream: ReadableStream<Uint8Array>): Promise<Uint8Array> =>
  new Uint8Array(await new Response(stream).arrayBuffer());

const streamOf = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start: (controller) => {
      controller.enqueue(bytes);
      controller.close();
    },
  });

const applyTransform = (pipeline: Sharp, options: TransformOptions): Sharp =>
  options.fit === "squeeze"
    ? pipeline.resize(options.width, options.height, { fit: "fill", kernel: "lanczos3" })
    : pipeline.resize(options.width, options.height, { fit: "inside", withoutEnlargement: true });

const encode = async (
  pipeline: Sharp,
  format: OutputFormat,
  quality: number,
): Promise<Uint8Array> => {
  const srgb = pipeline.toColourspace("srgb");
  const output = {
    rgba: () => srgb.ensureAlpha().raw({ depth: "uchar" }),
    "image/avif": () => srgb.avif({ quality }),
    "image/gif": () => srgb.gif(),
    "image/jpeg": () => srgb.jpeg({ quality }),
    "image/png": () => srgb.png(),
    "image/webp": () => srgb.webp(quality === 100 ? { lossless: true } : { quality }),
  }[format];
  return new Uint8Array(await output().toBuffer());
};

const transformer = (
  input: Promise<Uint8Array>,
  steps: ReadonlyArray<TransformOptions>,
  log: Array<TransformOptions>,
): ImageTransformer => ({
  transform: (options) => {
    log.push(options);
    return transformer(input, [...steps, options], log);
  },
  output: async ({ format, quality = 85, anim = true }) => {
    // `.rotate()` with no angle applies the EXIF orientation, as Cloudflare does.
    // Each step is its own pipeline, as Cloudflare applies them in order.
    const image = await steps.reduce(
      async (previous, step) =>
        applyTransform(sharp(await previous), step)
          .png()
          .toBuffer(),
      sharp(await input)
        .rotate()
        .png()
        .toBuffer(),
    );
    // Cloudflare keeps every frame unless told not to, which this cannot stand in for.
    const { pages = 1 } = await sharp(await input).metadata();
    assert.isFalse(anim && pages > 1, "asked for an animation");
    const bytes = await encode(sharp(image), format, quality);
    return { image: () => streamOf(bytes), contentType: () => format };
  },
});

/** A stand-in binding, and the transformations it has been asked for. */
export const make = () => {
  const log: Array<TransformOptions> = [];
  return {
    log,
    binding: {
      info: async (stream) => {
        const metadata = await sharp(await bytesOf(stream)).metadata();
        const upright = (metadata.orientation ?? 1) >= 5;
        return {
          format: `image/${metadata.format}`,
          width: upright ? metadata.height : metadata.width,
          height: upright ? metadata.width : metadata.height,
        };
      },
      input: (stream) => transformer(bytesOf(stream), [], log),
    } satisfies ImagesBinding,
  };
};
