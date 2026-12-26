import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Pressable, Text } from "react-native";

export type Look = Pick<PluginHostProps, "theme" | "layout">;

// What the plugin's own parts of the page have in common.
export function useStyles({ theme, layout }: Look) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  return {
    colors,
    // A finger needs more room than a mouse.
    touch: layout.compact ? 44 : 32,
    padding: layout.compact ? 16 : 24,
    title: { color: colors.foreground, fontSize: base, fontWeight: "600" },
    text: { color: colors.foreground, fontSize: base },
    muted: { color: colors.foregroundMuted, fontSize: base },
    detail: { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 },
    danger: { color: colors.statusDanger, fontSize: base },
    card: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, backgroundColor: colors.surface1 },
  } as const;
}

export function Button({ look, label, onPress }: { look: Look; label: string; onPress: () => void }) {
  const { colors, touch, text } = useStyles(look);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={{
        alignSelf: "flex-start",
        minHeight: touch,
        justifyContent: "center",
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 8,
      }}
    >
      <Text style={text}>{label}</Text>
    </Pressable>
  );
}
