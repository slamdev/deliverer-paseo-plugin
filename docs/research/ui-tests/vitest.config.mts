import { playwright } from "@vitest/browser-playwright";
import { reactNative } from "vitest-native";
import { defineConfig } from "vitest/config";

// Paseo's own app tests swap react-native the same way.
const web = { alias: [{ find: /^react-native$/, replacement: "react-native-web" }] };

export default defineConfig({
  test: {
    projects: [
      {
        resolve: web,
        test: { name: "dom", environment: "jsdom", include: ["tests/*.dom.test.tsx"] },
      },
      {
        resolve: web,
        // The names react-native-web and React expect a bundler to replace.
        define: { __DEV__: "true", global: "globalThis" },
        test: {
          name: "browser",
          include: ["tests/*.browser.test.tsx"],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ launchOptions: { channel: "chrome" } }),
            instances: [{ browser: "chromium" }],
          },
        },
      },
      ...(["ios", "android"] as const).map((platform) => ({
        plugins: [reactNative({ platform })],
        test: { name: platform, include: ["tests/*.native.test.tsx"] },
      })),
      {
        test: { name: "renderer", environment: "node", include: ["tests/*.renderer.test.tsx"] },
      },
    ],
  },
});
