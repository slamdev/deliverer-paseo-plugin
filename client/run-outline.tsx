import { ScrollView } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { RunView, SkillsView } from "../shared/run";
import { type Look, useStyles } from "./look";

const nameSkills = (skills: SkillsView) =>
  skills.from === "tried" ? `${skills.commit.slice(0, 7)} · ${skills.date}` : `${skills.directory} · not tried`;

export function RunOutline({ look, run }: { look: Look; run: RunView }) {
  const styles = useStyles(look);
  return (
    <ScrollView contentContainerStyle={{ padding: 12, gap: 12 }}>
      <Text style={styles.detail} numberOfLines={3}>
        {run.work}
      </Text>
      <View role="list" aria-label="Run outline" style={{ gap: 6 }}>
        {run.stages.map(({ name, agents }) => {
          const skills = agents.at(-1)?.skills;
          const open = agents.reduce((sum, { round }) => sum + (round?.questions.length ?? 0), 0);
          return (
            <View
              key={name}
              role="listitem"
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                minHeight: 28,
              }}
            >
              <View style={{ flexShrink: 1 }}>
                <Text style={skills ? styles.title : styles.muted}>{name}</Text>
                {skills && <Text style={styles.detail}>{nameSkills(skills)}</Text>}
              </View>
              {!skills && <Text style={styles.detail}>not started</Text>}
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
