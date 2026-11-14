import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The live contract suite (tests/live) runs against a deployed API, so it has
// no database setup. Run it with `npm run test:live`.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/live/**/*.test.ts"],
    testTimeout: 30_000,
  },
});
