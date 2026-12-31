import { recommended } from "@effect/tsgo/oxlint-presets";
import effect from "@enfect/oxlint";
import * as Record from "effect/Record";
import { defineConfig } from "vite-plus";

/** The Oxlint config shape the presets share, named without depending on `oxlint` directly. */
type OxlintConfig = typeof recommended;

/** `config` with every `warn` raised to `error`: this repository has no warn tier, since `vp check` passes on warnings. */
const atError = (config: OxlintConfig): OxlintConfig => ({
  ...config,
  rules: Record.map(config.rules ?? {}, (setting) =>
    setting === "warn"
      ? "error"
      : Array.isArray(setting) && setting[0] === "warn"
        ? ["error", ...setting.slice(1)]
        : setting,
  ),
});

const ignorePatterns = ["**/dist/**", "**/coverage/**", "**/node_modules/**", ".changeset/*.md"];

// Each package's type-check projects: its `src` first, then its tests.
const typeChecks = [
  "packages/effect-media/tsconfig.json",
  "packages/effect-media/tests/tsconfig.json",
  "packages/effect-media-sharp/tsconfig.json",
  "packages/effect-media-sharp/tests/tsconfig.json",
  "packages/effect-media-wasm/tsconfig.json",
  "packages/effect-media-wasm/tsconfig.portable.json",
  "packages/effect-media-wasm/tests/tsconfig.json",
  "packages/effect-media-cloudflare/tsconfig.json",
  "packages/effect-media-cloudflare/tests/tsconfig.json",
  "packages/conformance/tsconfig.json",
] as const;

export default defineConfig({
  // Staged-file checks run by `vp staged` (pre-commit).
  staged: {
    "*.{js,ts,json,md,yaml,yml}": "vp check --fix",
  },
  fmt: {
    ignorePatterns,
  },
  lint: {
    ignorePatterns,
    // Type-aware linting through the tsrs that vite-plus bundles, patched by
    // `effect-tsgo patch --oxlint` (the `prepare` script) so that
    // `@effect/tsgo`'s `effecttsgo/*` rules run too.
    extends: [atError(recommended), atError(effect.configs.recommended)],
    plugins: ["typescript", "unicorn", "oxc", "import", "vitest"],
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
    },
    rules: {
      // `_tag` is how Effect's tagged unions are told apart.
      "no-underscore-dangle": "off",
    },
    options: { typeAware: true, typeCheck: true },
    overrides: [
      // Run by Node and Vite themselves, outside any Effect runtime.
      {
        files: ["scripts/bundle-budgets.ts", "scripts/pure-calls.ts"],
        rules: {
          "effect/avoid-direct-json": "off",
          "effect/avoid-native-fetch": "off",
          "effect/avoid-native-object-helpers": "off",
          "effect/avoid-node-imports": "off",
          "effect/avoid-process-env": "off",
          "effect/avoid-sync-fs": "off",
          "effect/avoid-try-catch": "off",
          "effect/avoid-untagged-errors": "off",
          "effect/casting-awareness": "off",
          "effect/imperative-loops": "off",
          "effect/no-length-comparison": "off",
          "effect/no-runtime-typeof": "off",
          "effect/no-unsafe-dictionary-type": "off",
          "effect/prefer-array-match": "off",
          "effect/prefer-effect-is": "off",
          "effect/prefer-option-over-null": "off",
          "effect/use-command-executor-service": "off",
          "effect/use-console-service": "off",
          "effect/use-filesystem-service": "off",
          "effect/use-path-service": "off",
        },
      },
      {
        // The byte-stream walker the metadata parsers share: a loop, because
        // recursion over a file's segments could overflow the stack.
        files: ["packages/*/src/internal/scan.ts"],
        rules: { "effect/imperative-loops": "off" },
      },
      {
        // Per-pixel and per-bit loops over byte buffers: an `Array` pipeline
        // here would allocate for every one.
        files: [
          "packages/*/src/internal/kernels.ts",
          "packages/*/src/internal/png.ts",
          "packages/*/src/internal/inflate.ts",
        ],
        rules: { "effect/imperative-loops": "off" },
      },
      {
        // Node-only code that reads files without pulling in a platform
        // package: the wasm Node loader, the test harness and its fixtures.
        files: ["packages/effect-media-wasm/src/WasmNode.ts", "packages/conformance/**"],
        rules: { "effect/use-filesystem-service": "off", "effect/avoid-sync-fs": "off" },
      },
      {
        // Compares the decompressor with zlib itself, at every block type.
        files: ["packages/effect-media/tests/Inflate.test.ts"],
        rules: { "effect/avoid-node-imports": "off" },
      },
      {
        // Reads the committed fixtures as modules load, without a platform package.
        files: ["packages/effect-media/tests/fixture.ts"],
        rules: { "effect/use-filesystem-service": "off", "effect/avoid-sync-fs": "off" },
      },
      {
        // One-off Node scripts, such as the fixture generator: plain
        // sequential code reads best.
        files: ["packages/*/scripts/**"],
        rules: {
          "effect/imperative-loops": "off",
          "effect/use-command-executor-service": "off",
          "no-await-in-loop": "off",
        },
      },
      {
        // `Data.TaggedEnum` cases with no fields are empty objects by design.
        files: ["packages/effect-media/src/internal/containers.ts"],
        rules: { "typescript/no-generated-empty-object-type": "off" },
      },
      {
        // The config loads before dependencies resolve, so it can't import `effect`.
        files: ["vite.config.ts"],
        rules: { "effect/avoid-native-object-helpers": "off" },
      },
      {
        files: ["**/tests/**"],
        rules: {
          // Count the `assert*` helpers tests share as assertions.
          "vitest/expect-expect": [
            "error",
            { assertFunctionNames: ["assert", "assert.*", "assert*"] },
          ],
        },
      },
    ],
  },
  run: {
    cache: true,
    tasks: {
      // The type gate of record: the Effect-patched tsc over each package's
      // source (the core without Node or DOM types) and then its tests.
      check: {
        command: typeChecks.map((project) => `tsc -p ${project}`),
      },
      build: {
        command: "vp run -r build",
      },
      "test:unit": {
        command: "vp run -r test run",
      },
      // What each public entry costs an app, against bundle-budgets.json:
      // fails when one outgrows its budget or stops tree-shaking. `-- --write`
      // resets the budgets to today's sizes plus 10%.
      "bundle:budgets": {
        command: "node scripts/bundle-budgets.ts",
        dependsOn: ["build"],
        cache: false,
      },
      fallow: {
        command: "vp exec fallow",
        cache: false,
      },
      "fallow:audit": {
        command: "vp exec fallow audit --base origin/main --quiet",
        cache: false,
      },
      // alchemy.run.ts, the repository's GitHub settings. Owner-run: it needs
      // an admin GitHub token and the state store's Cloudflare credentials.
      "github:plan": { command: "alchemy plan alchemy.run.ts --stage github", cache: false },
      "github:deploy": { command: "alchemy deploy alchemy.run.ts --stage github", cache: false },
      // The single CI command, in order, stopping at the first failure.
      ci: {
        command: [
          "vp check",
          "vp run check",
          "vp run test:unit",
          "vp run build",
          "vp run bundle:budgets",
          "pnpm audit --audit-level high",
        ],
        cache: false,
      },
      // The `latest` CI leg: only what depends on Node, so the Node-independent
      // gates run once.
      "ci:node": {
        command: ["vp run test:unit", "vp run build"],
        cache: false,
      },
    },
  },
});
