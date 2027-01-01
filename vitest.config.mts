import { defineConfig } from "vitest/config";

// The whole suite runs once per storage backend. SQLITE_PATH is pinned to its default (inside each
// test's temporary folder), so a path in a local .env can never point the tests at a real database.
export default defineConfig({
  test: {
    projects: ["sqlite", "json"].map(backend => ({
      test: { name: backend, env: { STORAGE_BACKEND: backend, SQLITE_PATH: "" } },
    })),
  },
});
