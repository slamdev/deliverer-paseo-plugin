import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { type Look, useStyles } from "./look";
import { pressOnSpace } from "./press-on-space";

interface Props {
  look: Look;
  role: "radio" | "checkbox";
  // What a screen reader says instead of all that the row shows.
  name?: string;
  picked: boolean;
  onPress: () => void;
  children: ReactNode;
}

// One of several things to choose.
export function OptionRow({ look, role, name, picked, onPress, children }: Props) {
  const { colors, field } = useStyles(look);
  const [on, off] = role === "checkbox" ? ["SquareCheck", "Square"] : ["CircleDot", "Circle"];
  return (
    <Pressable
      role={role}
      aria-label={name}
      aria-checked={picked}
      onPress={onPress}
      {...pressOnSpace(onPress)}
      style={{
        ...field,
        flexDirection: "row",
        gap: 10,
        borderColor: picked ? colors.accent : colors.border,
        backgroundColor: picked ? colors.surface2 : colors.surface0,
      }}
    >
      <View style={{ paddingTop: 2 }}>
        <Icon name={picked ? on : off} size={16} color={picked ? colors.accent : colors.foregroundMuted} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>{children}</View>
    </Pressable>
  );
}
