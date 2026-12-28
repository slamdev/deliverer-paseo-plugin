import { defineConfig } from "@playwright/test";
import "./tests/without-outer-git.ts";

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/setup.ts",
  // Runs after a failed setup too, unlike a function that the setup returns.
  globalTeardown: "./tests/e2e/teardown.ts",
  // A test that fails only sometimes is a failure, in CI too.
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  // A runner of GitHub takes up to five times as long as a workstation, and a whole run starts a dozen agents.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: {
    channel: "chrome",
    // Chrome refuses to start its own sandbox as root.
    launchOptions: { chromiumSandbox: process.getuid?.() !== 0 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
