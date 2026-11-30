import { configDefaults, defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    // B3: the store-parity tests run under vitest.db.config.ts (`npm run test:db`), on both stores.
    exclude: [...configDefaults.exclude, "**/__db__/**"],
    // Step 0.7 (architecture refactor programme): coverage ratchet. Applies
    // only under `--coverage` (root `npm run coverage`); plain `vitest run` is
    // unchanged. Thresholds are the values measured 2026-09-27 on
    // refactor/g0-lock, rounded DOWN: raise them as coverage grows, never lower.
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/__tests__/**", "src/**/*.test.{ts,tsx}", "src/__golden__/**"],
      // Ratchet: measured on 2026-09-27 minus a 1-point margin for environment variance; raise, never lower.
      // Vitest 5 (Nov 30, 2026) counts functions and branches inside each file more finely than vitest 3 did, so the
      // same tests measure lower. Thresholds that then failed were reset to the new measure minus 1 point; the rest stand.
      thresholds: { statements: 79, branches: 79, functions: 85, lines: 79 },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  // Automatic JSX runtime (issue #21 M4): lets .tsx component tests use
  // renderToStaticMarkup without every source file needing an explicit
  // `import React from "react"` — matches Next.js's own bundler JSX runtime,
  // no new dependency (esbuild ships this transform already).
  esbuild: {
    jsx: "automatic",
  },
  // The same setting for Vite 8, which compiles with oxc and reads tsconfig's `jsx: "preserve"` (Next's setting)
  // unless told otherwise. Without it every .tsx import fails to parse once Vite 8 is the one installed.
  oxc: { jsx: { runtime: "automatic" } },
});
