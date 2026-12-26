import { ScrollView } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { RunView } from "../shared/run";
import { type Look, useStyles } from "./look";

export function RunOutline({ look, run }: { look: Look; run: RunView }) {
  const styles = useStyles(look);
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }}>
      <Text style={styles.detail} numberOfLines={3}>
        {run.work}
      </Text>
      <View role="list" aria-label="Run outline" style={{ gap: 2 }}>
        {run.stages.map(({ name, agents }) => {
          const started = agents.length > 0;
          const open = agents.reduce((sum, { round }) => sum + (round?.questions.length ?? 0), 0);
          return (
            <View
              key={name}
              role="listitem"
              style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", minHeight: 28 }}
            >
              <Text style={started ? styles.title : styles.muted}>{name}</Text>
              {!started && <Text style={styles.detail}>not started</Text>}
              {open > 0 && (
                <Text style={{ ...styles.detail, color: styles.colors.statusWarning }}>
                  {open === 1 ? "1 question" : `${open} questions`}
                </Text>
              )}
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}
