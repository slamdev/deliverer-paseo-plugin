import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/setup.ts",
  // Runs after a failed setup too, unlike a function that the setup returns.
  globalTeardown: "./tests/e2e/teardown.ts",
  // A test that fails only sometimes is a failure, in CI too.
  retries: 0,
  reporter: "list",
  use: {
    channel: "chrome",
    // Chrome refuses to start its own sandbox as root.
    launchOptions: { chromiumSandbox: process.getuid?.() !== 0 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
