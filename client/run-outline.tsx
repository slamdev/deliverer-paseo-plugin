import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { Fragment } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  AgentView,
  ChildView,
  Leftovers,
  RunView,
  SkillsView,
  StageState,
  StageView,
  StatsWithUsesView,
} from "../shared/run";
import { type NameInPhase, PHASE_NAMES, PHASES } from "../shared/stages";
import { type Look, useStyles } from "./look";
import { describeStats, describeStatsWithUses } from "./stats-words";
import { describeAgent, describeChild, describeStage, STATES } from "./state-words";
import { useProvidersForNames } from "./use-providers";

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
  shown: AgentView | ChildView;
  onOpen: (agent: AgentView | ChildView) => void;
}

export function RunOutline({ look, run, shown, onOpen }: Props) {
  const { detail, beside } = useStyles(look);
  const { data: listed } = useProvidersForNames();
  const nameStats = (stats?: StatsWithUsesView) => stats && describeStatsWithUses(stats, listed?.entries ?? []);
  const chatOf = (agent: AgentView | ChildView) => ({ selected: agent === shown, onPress: () => onOpen(agent) });
  const childLines = ({ children }: AgentView, under: number) =>
    children.map((child) => (
      <Line
        key={child.id}
        look={look}
        under={under + child.depth}
        name={child.name}
        state={child.state}
        words={describeChild(child)}
        stats={nameStats(child.stats)}
        {...chatOf(child)}
      />
    ));
  const stageLines = (stage: StageView) => {
    const { name, state, agents, waitingTickets = [] } = stage;
    const [only, ...others] = agents.filter(({ replaced }) => !replaced);
    const several = others.length > 0 || waitingTickets.length > 0;
    return (
      <Fragment key={name}>
        <Line
          look={look}
          name={name}
          state={state}
          words={describeStage(stage)}
          stats={nameStats(stage.stats)}
          detail={nameAllSkills(stage)}
          {...(only && !several && chatOf(only))}
        />
        {only && !several && childLines(only, 0)}
        {agents
          .filter((agent) => several || agent !== only)
          .map((agent) => (
            <Fragment key={agent.id}>
              <Line
                look={look}
                under={1}
                name={agent.name}
                state={agent.state}
                words={withType(describeAgent(agent), agent.ticketType)}
                stats={nameStats(agent.stats)}
                {...chatOf(agent)}
              />
              {childLines(agent, 1)}
            </Fragment>
          ))}
        {waitingTickets.map(({ reference, title, type }) => (
          <Line
            key={reference}
            look={look}
            under={1}
            name={title}
            state="not started"
            words={withType("waits to start", type)}
          />
        ))}
      </Fragment>
    );
  };
  return (
    <ScrollView contentContainerStyle={{ padding: 8 }}>
      <View role="group" aria-label="Run outline" style={{ gap: 2 }}>
        {PHASE_NAMES.map((phase) => {
          const stages = run.stages.filter(({ name }) => Object.values<NameInPhase>(PHASES[phase]).includes(name));
          const phaseStats = run.phaseStats?.[phase];
          return (
            stages.length > 0 && (
              <View key={phase} style={{ gap: 2 }}>
                <View style={{ ...beside, paddingHorizontal: 8, paddingTop: 12, paddingBottom: 4 }}>
                  {/* React Native's types lack the level. */}
                  <Text role="heading" {...{ "aria-level": 2 }} style={{ ...detail, fontWeight: "600" }}>
                    {phase}
                  </Text>
                  {phaseStats && <Text style={{ ...detail, flexShrink: 1 }}>{describeStats(phaseStats)}</Text>}
                </View>
                <View role="list" aria-label={phase} style={{ gap: 2 }}>
                  {stages.map(stageLines)}
                </View>
              </View>
            )
          );
        })}
      </View>
      {/* The summary of a finished run names them. */}
      {run.leftovers && !run.summary && <LeftoverList look={look} leftovers={run.leftovers} />}
    </ScrollView>
  );
}

function LeftoverList({ look, leftovers: { workspaces, branches } }: { look: Look; leftovers: Leftovers }) {
  const { title, text, detail } = useStyles(look);
  const lines = [
    ...branches.map((branch) => ({ name: branch, why: "This branch is not merged into the run's.", directory: null })),
    // By its folder's name, because the whole path is too long for a title.
    ...workspaces.map(({ directory, why }) => ({ name: directory.split(/[\\/]/).at(-1), why, directory })),
  ];
  return (
    <View style={{ gap: 8, padding: 8, paddingTop: 16 }}>
      <Text style={title}>Left by child agents</Text>
      {lines.map(({ name, why, directory }) => (
        <View key={directory ?? `branch ${name}`}>
          <Text style={text} selectable>
            {name}
          </Text>
          <Text style={detail} selectable>
            {why}
          </Text>
          {directory && (
            <Text style={detail} selectable>
              {directory}
            </Text>
          )}
        </View>
      ))}
    </View>
  );
}

interface LineProps {
  look: Look;
  // How far below its stage it belongs. A stage's own line has 0.
  under?: number;
  name: string;
  state: StageState;
  words: string;
  stats?: string | undefined;
  detail?: string;
  selected?: boolean;
  // Without it there is no chat to open.
  onPress?: () => void;
}

function Line({ look, under = 0, name, state, words, stats, detail, selected = false, onPress }: LineProps) {
  const styles = useStyles(look);
  const { icon, color, needsHuman } = STATES[state];
  const stateText = (
    <Text style={needsHuman ? { ...styles.detail, color: styles.colors[color] } : styles.detail}>{words}</Text>
  );
  const content = (
    <>
      <Icon name={icon} size={16} color={styles.colors[color]} />
      <View style={{ flex: 1 }}>
        {/* Wraps, so that long words about its state don't cut off a stage's name. */}
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8 }}>
          <Text
            style={{
              ...(state === "not started" ? styles.muted : under ? styles.text : styles.title),
              flexGrow: 1,
              flexShrink: 1,
            }}
            numberOfLines={1}
          >
            {name}
          </Text>
          {under === 0 && stateText}
        </View>
        {/* Below, because the title of a ticket takes the whole line. */}
        {under > 0 && stateText}
        {stats && <Text style={styles.detail}>{stats}</Text>}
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
    paddingLeft: 8 + 16 * under,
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
