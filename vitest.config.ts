import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["tests/unit/**/*.test.ts"] } },
      { test: { name: "server", include: ["tests/server/**/*.test.ts"] } },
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
