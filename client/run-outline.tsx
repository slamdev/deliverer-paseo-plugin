import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Fragment } from "react";
import { Pressable, Text, View } from "react-native";
import type { AgentView, RunView, SkillsView, StageState, StageView } from "../shared/run";
import { type Look, useStyles } from "./look";
import { describe, STATES } from "./state-words";

const nameSkills = (skills: SkillsView) =>
  skills.from === "tried" ? `${skills.commit.slice(0, 7)} · ${skills.date}` : `${skills.directory} · not tried`;

// Several after an update of the plugin between two of its agents.
const nameAllSkills = ({ agents }: StageView) =>
  [...new Set(agents.map(({ skills }) => nameSkills(skills)))].join(", ");

const withType = (words: string, type?: string) => (type ? `${type} · ${words}` : words);

interface Props {
  look: Look;
  run: RunView;
  // Whose chat is shown.
  shown: AgentView;
  onOpen: (agent: AgentView) => void;
}

export function RunOutline({ look, run, shown, onOpen }: Props) {
  const chatOf = (agent: AgentView) => ({ selected: agent === shown, onPress: () => onOpen(agent) });
  return (
    <ScrollView contentContainerStyle={{ padding: 8 }}>
      <View role="list" aria-label="Run outline" style={{ gap: 2 }}>
        {run.stages.map((stage) => {
          const { name, state, agents, waitingTickets = [] } = stage;
          const [only, ...others] = agents;
          const several = others.length > 0 || waitingTickets.length > 0;
          return (
            <Fragment key={name}>
              <Line
                look={look}
                name={name}
                state={state}
                words={describe(state, agents)}
                detail={nameAllSkills(stage)}
                {...(only && !several && chatOf(only))}
              />
              {several &&
                agents.map((agent) => (
                  <Line
                    key={agent.id}
                    look={look}
                    under
                    name={agent.name}
                    state={agent.state}
                    words={withType(describe(agent.state, [agent]), agent.ticketType)}
                    {...chatOf(agent)}
                  />
                ))}
              {waitingTickets.map(({ reference, title, type }) => (
                <Line
                  key={reference}
                  look={look}
                  under
                  name={title}
                  state="not started"
                  words={withType("waits to start", type)}
                />
              ))}
            </Fragment>
          );
        })}
      </View>
    </ScrollView>
  );
}

interface LineProps {
  look: Look;
  // Belongs to the stage above.
  under?: boolean;
  name: string;
  state: StageState;
  words: string;
  detail?: string;
  selected?: boolean;
  // Without it there is no chat to open.
  onPress?: () => void;
}

function Line({ look, under = false, name, state, words, detail, selected = false, onPress }: LineProps) {
  const styles = useStyles(look);
  const { icon, color, needsHuman } = STATES[state];
  const stateText = (
    <Text style={needsHuman ? { ...styles.detail, color: styles.colors[color] } : styles.detail}>{words}</Text>
  );
  const content = (
    <>
      <Icon name={icon} size={16} color={styles.colors[color]} />
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            style={{ ...(state === "not started" ? styles.muted : under ? styles.text : styles.title), flex: 1 }}
            numberOfLines={1}
          >
            {name}
          </Text>
          {!under && stateText}
        </View>
        {/* Below, because the title of a ticket takes the whole line. */}
        {under && stateText}
        {detail && <Text style={styles.detail}>{detail}</Text>}
      </View>
    </>
  );
  const style = {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: styles.touch,
    paddingVertical: 4,
    paddingRight: 8,
    paddingLeft: under ? 24 : 8,
    borderRadius: 8,
    backgroundColor: selected ? styles.colors.surface2 : "transparent",
  } as const;
  return (
    <View role="listitem">
      {onPress ? (
        <Pressable
          role="button"
          aria-label={`${name}, ${words}`}
          // React Native's types lack it.
          {...{ "aria-current": selected }}
          onPress={onPress}
          style={style}
        >
          {content}
        </Pressable>
      ) : (
        <View style={style}>{content}</View>
      )}
    </View>
  );
}
