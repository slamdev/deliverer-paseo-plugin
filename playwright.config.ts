// PROTOTYPE, throwaway: what does a browser test on GitHub Actions cost, and what does a failure leave behind?
import { readFileSync } from "node:fs";
import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 20_000,
  reporter: [["list"], ["github"]],
  use: {
    baseURL: JSON.parse(readFileSync(".paseo-dev/state.json", "utf8")).url,
    channel: "chrome",
    chromiumSandbox: process.getuid!() !== 0,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
