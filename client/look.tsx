import type { PluginHostProps } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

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
  // What a screen reader says instead, where several have the same label.
  name?: string;
  // The one that the page is there for.
  main?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

export function Button({ look, label, name, main = false, disabled = false, onPress }: ButtonProps) {
  const { colors, touch, text } = useStyles(look);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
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
      <Text style={{ ...text, color: main ? colors.accentForeground : colors.foreground }}>{label}</Text>
    </Pressable>
  );
}

export function Page({ look, title, children }: { look: Look; title: string; children: ReactNode }) {
  const { padding, title: heading } = useStyles(look);
  return (
    <ScrollView contentContainerStyle={{ padding, gap: 12, maxWidth: 720 }}>
      <Text style={heading}>{title}</Text>
      {children}
    </ScrollView>
  );
}

export function Work({ look, work }: { look: Look; work: string }) {
  const { card, text } = useStyles(look);
  return (
    <View style={{ ...card, padding: 12 }}>
      <Text style={text} selectable>
        {work}
      </Text>
    </View>
  );
}
