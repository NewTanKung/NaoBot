import { defineConfig } from "@playwright/test";
export default defineConfig({ testDir: "./tests", testMatch: "**/*.spec.ts", use: { baseURL: "http://127.0.0.1:5173", browserName: "chromium", channel: "msedge", headless: true },
  webServer: { command: "npm run dev -- --port 5173 --strictPort", url: "http://127.0.0.1:5173", reuseExistingServer: false }, timeout: 30000,
});
