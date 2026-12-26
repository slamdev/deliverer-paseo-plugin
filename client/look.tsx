import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Pressable, Text } from "react-native";

export type Look = Pick<PluginHostProps, "theme" | "layout">;

// What the plugin's own parts of the page have in common.
export function useStyles({ theme, layout }: Look) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  // A finger needs more room than a mouse.
  const touch = layout.compact ? 44 : 32;
  return {
    colors,
    touch,
    padding: layout.compact ? 16 : 24,
    title: { color: colors.foreground, fontSize: base, fontWeight: "600" },
    text: { color: colors.foreground, fontSize: base },
    muted: { color: colors.foregroundMuted, fontSize: base },
    detail: { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 },
    danger: { color: colors.statusDanger, fontSize: base },
    // Something to press or to type in.
    field: {
      minHeight: touch,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 8,
    },
    card: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, backgroundColor: colors.surface1 },
  } as const;
}

interface ButtonProps {
  look: Look;
  label: string;
  onPress: () => void;
  // Stands out as what comes next.
  main?: boolean;
  disabled?: boolean;
}

export function Button({ look, label, onPress, main = false, disabled = false }: ButtonProps) {
  const { colors, touch, text } = useStyles(look);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={{
        alignSelf: "flex-start",
        minHeight: touch,
        justifyContent: "center",
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: main ? colors.accent : colors.border,
        borderRadius: 8,
        backgroundColor: main ? colors.accent : "transparent",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={main ? { ...text, color: colors.accentForeground } : text}>{label}</Text>
    </Pressable>
  );
}
