import { defineConfig } from "vite-plus";
import { pureCalls } from "../../scripts/pure-calls.ts";

export default defineConfig({
  pack: {
    // One ESM module and declaration file per public module, so each is
    // importable by its PascalCase subpath and tree-shakes on its own.
    entry: {
      index: "src/index.ts",
      ByteSource: "src/ByteSource.ts",
      CaptureTime: "src/CaptureTime.ts",
      Color: "src/Color.ts",
      Encoded: "src/Encoded.ts",
      Exif: "src/Exif.ts",
      Geometry: "src/Geometry.ts",
      Image: "src/Image.ts",
      ImageBackend: "src/ImageBackend.ts",
      Limits: "src/Limits.ts",
      MediaError: "src/MediaError.ts",
      MediaType: "src/MediaType.ts",
      Raster: "src/Raster.ts",
      ThumbHash: "src/ThumbHash.ts",
      Transform: "src/Transform.ts",
      Video: "src/Video.ts",
      Xmp: "src/Xmp.ts",
    },
    platform: "neutral",
    unbundle: true,
    plugins: [pureCalls()],
    dts: { generator: "tsgo" },
    sourcemap: true,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // On for every run, so CI enforces the floor. Raise it as coverage grows; never lower it.
    coverage: {
      enabled: true,
      provider: "istanbul",
      reporter: ["text-summary", "json"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.ts"],
      thresholds: { statements: 85, branches: 75, functions: 78, lines: 85 },
    },
  },
});
