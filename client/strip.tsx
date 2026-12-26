import { Icon } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { RunView, StageState } from "../shared/run";
import { Button, type Look, useStyles } from "./look";
import { STATES } from "./state-words";

export interface Elsewhere {
  name: string;
  state: StageState;
  words: string;
  onOpen: () => void;
}

// Above a chat: what else goes on in the run that the human should know of.
export function Strip({ look, places }: { look: Look; places: Elsewhere[] }) {
  const { colors, padding, text } = useStyles(look);
  if (places.length === 0) return null;
  return (
    <View
      role="list"
      aria-label="Elsewhere in this run"
      style={{
        gap: 8,
        paddingHorizontal: padding,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      {places.map(({ name, state, words, onOpen }, index) => (
        <View key={index} role="listitem" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name={STATES[state].icon} size={16} color={colors[STATES[state].color]} />
          <Text style={{ ...text, flex: 1 }}>
            {name}: {words}
          </Text>
          <Button look={look} label="Open" name={`Open ${name}`} onPress={onOpen} />
        </View>
      ))}
    </View>
  );
}

// Above every chat of a stopped run, because its agents answer the human all the same.
export function StoppedStrip({ look, notStopped }: { look: Look } & NonNullable<RunView["stopped"]>) {
  const { colors, padding, text, danger } = useStyles(look);
  return (
    <View
      role="status"
      style={{
        flexDirection: "row",
        gap: 8,
        paddingHorizontal: padding,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <View style={{ paddingTop: 2 }}>
        <Icon name={STATES.stopped.icon} size={16} color={colors[STATES.stopped.color]} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={text}>This run is stopped. Its agents still answer what you write.</Text>
        {notStopped.length > 0 && (
          <Text style={danger}>Could not be stopped, and may still be working: {notStopped.join(", ")}</Text>
        )}
      </View>
    </View>
  );
}
