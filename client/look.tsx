import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { Reason } from "../shared/run";

export type Look = Pick<PluginHostProps, "theme" | "layout">;

// What the plugin's own parts of the page have in common.
export function useStyles({ theme, layout }: Look) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  // A finger needs more room than a mouse.
  const touch = layout.compact ? 44 : 32;
  const padding = layout.compact ? 16 : 24;
  return {
    colors,
    touch,
    padding,
    title: { color: colors.foreground, fontSize: base, fontWeight: "600" },
    text: { color: colors.foreground, fontSize: base },
    muted: { color: colors.foregroundMuted, fontSize: base },
    detail: { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 },
    // Stats after a name, or under it where there is no room.
    beside: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8 },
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
    // Above a chat, from edge to edge.
    band: {
      paddingHorizontal: padding,
      borderBottomWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface1,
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

interface HeaderProps {
  look: Look;
  title: string;
  // The stats beside the title.
  stats?: string | undefined;
  detail: string;
  // The way back, before the title.
  back?: ReactNode;
  // What can be pressed after it.
  children?: ReactNode;
}

export function Header({ look, title, stats, detail, back, children }: HeaderProps) {
  const styles = useStyles(look);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 52,
        paddingHorizontal: 16,
        paddingVertical: 4,
        borderBottomWidth: 1,
        borderColor: styles.colors.border,
      }}
    >
      {back}
      <View style={{ flex: 1 }}>
        <View style={styles.beside}>
          <Text style={{ ...styles.title, flexShrink: 1 }} numberOfLines={1}>
            {title}
          </Text>
          {stats && <Text style={{ ...styles.detail, flexShrink: 1 }}>{stats}</Text>}
        </View>
        <Text style={styles.detail} numberOfLines={1}>
          {detail}
        </Text>
      </View>
      {children}
    </View>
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

interface ReasonsProps {
  look: Look;
  reasons: Reason[];
  openSettings: () => void;
  // Only a refused start can be about the run of another workspace.
  openRun?: (workspaceId: string) => void;
}

// What is wrong, and how to repair it.
export function Reasons({ look, reasons, openSettings, openRun }: ReasonsProps) {
  const { colors, text, muted } = useStyles(look);
  return reasons.map(({ title, detail, inSettings, run }) => (
    <View key={`${title} ${detail}`} style={{ flexDirection: "row", gap: 8 }}>
      <View style={{ paddingTop: 2 }}>
        <Icon name="CircleAlert" size={16} color={colors.statusDanger} />
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        <Text style={text}>{title}</Text>
        <Text style={muted} selectable>
          {detail}
        </Text>
        {inSettings && <Button look={look} label="Open the settings" onPress={openSettings} />}
        {run && openRun && <Button look={look} label="Open the run" onPress={() => openRun(run)} />}
      </View>
    </View>
  ));
}
