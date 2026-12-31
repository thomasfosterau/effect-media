import { defineConfig } from "vite-plus";
import { pureCalls } from "../../scripts/pure-calls.ts";

export default defineConfig({
  pack: {
    entry: {
      index: "src/index.ts",
      WasmBackend: "src/WasmBackend.ts",
      WasmNode: "src/WasmNode.ts",
      WasmSvg: "src/WasmSvg.ts",
    },
    platform: "neutral",
    unbundle: true,
    plugins: [pureCalls()],
    dts: { generator: "tsgo" },
    sourcemap: true,
  },
  // Resolve the workspace packages to their TypeScript source (see tsconfig.base.json).
  ssr: { resolve: { conditions: ["effect-media-source", "node", "development|production"] } },
  test: {
    include: ["tests/**/*.test.ts"],
    // Encoding AVIF at several sizes takes a few seconds.
    testTimeout: 60_000,
  },
});
