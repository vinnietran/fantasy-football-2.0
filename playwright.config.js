import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

// Run the same suite with firebase emulators:exec or the local Node backend.
// Never let a hosting build flag alone select live Firebase for a UI test.
const emulators = process.env.VITE_FIREBASE_EMULATORS === "1";
const port = emulators ? 4199 : 4198;
const baseURL = `http://127.0.0.1:${port}`;
const outputDir = emulators ? "test-results/firebase" : "test-results/local";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.js",
  outputDir,
  ...(emulators && { timeout: 60_000, expect: { timeout: 15_000 } }),
  use: { baseURL, screenshot: "only-on-failure", trace: "retain-on-failure" },
  projects: [
    { name: "mobile-chromium", use: devices["Pixel 5"] },
    { name: "mobile-webkit", use: devices["iPhone 13"] },
  ],
  webServer: {
    command: `node tests/serve-ui.mjs ${port}`,
    url: emulators ? baseURL : baseURL + "/api/me",
    reuseExistingServer: false,
    env: {
      VITE_BANKROLL_CLIENT_ID: "playwright_client",
      VITE_FIREBASE_HOSTING: emulators ? "1" : "0",
      VITE_FIREBASE_EMULATORS: emulators ? "1" : "0",
      PLAYOFF_STORE: "local",
      PLAYOFF_DATA_FILE: resolve(outputDir, `playoff-${randomUUID()}.json`),
    },
  },
});
