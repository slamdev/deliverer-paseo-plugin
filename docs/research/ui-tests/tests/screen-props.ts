import type { PluginScreenProps } from "@getpaseo/plugin/client";

export const screenProps: PluginScreenProps = {
  theme: {
    colors: {
      surface0: "#101010",
      surface1: "#1a1a1a",
      surface2: "#262626",
      border: "#333333",
      foreground: "#fafafa",
      foregroundMuted: "#999999",
      accent: "#2050ff",
      accentForeground: "#ffffff",
      statusSuccess: "#22c55e",
      statusWarning: "#f59e0b",
      statusDanger: "#ef4444",
    },
  },
  host: { id: "test-host", label: "Test host" },
  layout: { compact: false, platform: "web" },
  navigation: { openAgent: () => {}, openWorkspace: () => {} },
  params: {},
  openScreen: () => {},
};
