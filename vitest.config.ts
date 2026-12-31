import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    environment: "node",
    testTimeout: 15000,
    // Postgres tests drop a database after each case. Under a full parallel run that close can take longer than the default hook limit.
    hookTimeout: 30000
  }
});
