import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "core/index": "src/core/index.ts",
    "math/index": "src/math/index.ts",
    "swap/index": "src/swap/index.ts",
    "liquidity/index": "src/liquidity/index.ts",
    "assets/index": "src/assets/index.ts",
    "data/index": "src/data/index.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  splitting: true,
  treeshake: true,
  external: ["viem"],
});
