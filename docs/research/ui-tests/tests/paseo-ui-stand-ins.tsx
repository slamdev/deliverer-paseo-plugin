import type { SidebarRowProps } from "@getpaseo/plugin/client/ui";
import { Pressable, Text } from "react-native";

// The published `/client/ui` has types and no code, so every component a plugin uses needs one.
export function SidebarRow({ label, active, onPress }: SidebarRowProps) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}>
      <Text>{label ?? "(registered title)"}</Text>
    </Pressable>
  );
}
