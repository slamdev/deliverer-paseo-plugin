import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { RunView, SkillsView, StageState } from "../shared/run";
import { type Look, useStyles } from "./look";

const STATES: Record<
  StageState,
  { words: string; icon: string; color: "statusDanger" | "statusWarning" | "statusSuccess" | "foregroundMuted" }
> = {
  failed: { words: "failed", icon: "CircleAlert", color: "statusDanger" },
  waiting: { words: "waits for you", icon: "MessageCircleQuestion", color: "statusWarning" },
  running: { words: "running", icon: "LoaderCircle", color: "statusSuccess" },
  finished: { words: "finished", icon: "CircleCheck", color: "statusSuccess" },
  "not started": { words: "not started", icon: "Circle", color: "foregroundMuted" },
};

function describe({ state, agents }: RunView["stages"][number]): string {
  const { words } = STATES[state];
  const open = agents.reduce((sum, { round }) => sum + (round?.questions.length ?? 0), 0);
  if (open === 0) return words;
  const questions = open === 1 ? "1 question" : `${open} questions`;
  return state === "waiting" ? questions : `${words} · ${questions}`;
}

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
        {run.stages.map((stage) => {
          const { icon, color } = STATES[stage.state];
          const needsHuman = stage.state === "failed" || stage.state === "waiting";
          const { waitingTickets = [] } = stage;
          const skills = stage.agents.at(-1)?.skills;
          return (
            <View
              key={stage.name}
              role="listitem"
              style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28 }}
            >
              <Icon name={icon} size={16} color={styles.colors[color]} />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ ...(stage.state === "not started" ? styles.muted : styles.title), flex: 1 }}>
                    {stage.name}
                  </Text>
                  <Text style={needsHuman ? { ...styles.detail, color: styles.colors[color] } : styles.detail}>
                    {describe(stage)}
                  </Text>
                </View>
                {skills && <Text style={styles.detail}>{nameSkills(skills)}</Text>}
                {waitingTickets.length > 0 && (
                  <View role="list" aria-label="Tickets that wait to start" style={{ gap: 4, paddingTop: 4 }}>
                    {waitingTickets.map(({ reference, title }) => (
                      <View key={reference} role="listitem" style={{ flexDirection: "row", gap: 8 }}>
                        <Text style={{ ...styles.detail, flex: 1 }}>{title}</Text>
                        <Text style={styles.detail}>waits to start</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}
