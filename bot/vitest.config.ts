import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    env: {
      DISCORD_TOKEN: "test-token",
      DISCORD_CLIENT_ID: "test-client",
      DATABASE_PATH: ":memory:",
    },
    server: {
      deps: {
        external: [/^node:/],
      },
    },
  },
});
