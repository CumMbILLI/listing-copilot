import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so unit tests don't load the React Router plugin.
export default defineConfig({
  test: {
    include: ["app/**/*.test.{ts,tsx}"],
    environment: "node",
  },
});
