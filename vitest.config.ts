import path from "node:path";
import { defineConfig } from "vitest/config";
import "./tests/without-outer-git.ts";

export default defineConfig({
  test: {
    globalSetup: "tests/setup.ts",
    // By default Vitest writes a missing snapshot and passes, except in CI. `-u` still writes them.
    update: "none",
    projects: [
      { test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      {
        test: {
          name: "server",
          include: ["tests/server/**/*.test.ts"],
          // Clearing a workspace runs dozens of Git commands, and a runner of GitHub takes up to five times as long for
          // them as a workstation. Vitest's own limits, 1 second for a poll and 5 for a test, are too tight for that. A
          // poll ends as soon as it succeeds, so only a test that fails takes longer because of these.
          expect: { poll: { timeout: 15_000 } },
          testTimeout: 60_000,
        },
      },
      {
        resolve: {
          alias: [
            // Paseo's own app tests swap React Native the same way.
            { find: /^react-native$/, replacement: "react-native-web" },
            {
              find: /^@getpaseo\/plugin\/client$/,
              replacement: path.join(import.meta.dirname, "tests/ui/paseo-client.ts"),
            },
            {
              find: "@getpaseo/plugin/client/ui",
              replacement: path.join(import.meta.dirname, "tests/ui/paseo-ui.tsx"),
            },
          ],
        },
        // A fixed time zone, so that a test can name the time it expects on screen.
        test: { name: "ui", environment: "jsdom", include: ["tests/ui/**/*.test.tsx"], env: { TZ: "UTC" } },
      },
    ],
  },
});
