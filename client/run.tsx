import type { PluginTab } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { AgentView, RunView } from "../shared/run";
import { type Look, Page, Reasons, useStyles, Work } from "./look";
import { RunOutline } from "./run-outline";
import { needsHuman, useShownAgent } from "./shown-agent";
import { StageChat } from "./stage-chat";
import { describe } from "./state-words";
import { type Elsewhere, Strip } from "./strip";

interface Props {
  look: Look;
  workspaceId: string;
  run: RunView;
  tab: PluginTab;
  openSettings: () => void;
}

// The run outline and a chat: side by side, or on a phone by turns.
export function Run({ look, workspaceId, run, tab, openSettings }: Props) {
  const { colors } = useStyles(look);
  const shown = useShownAgent(run, tab);
  // Only a choice of several agents is worth a look at the outline before the chat.
  const [inOutline, setInOutline] = useState(shown !== null && !shown.opened && shown.active.agents.length > 1);
  // There is a moment between the run and its first agent.
  if (!shown) return <Starting look={look} name={run.stages[0]?.name ?? ""} work={run.work} />;
  const { stage, agent, active, followed } = shown;
  const open = (opened: AgentView) => {
    shown.open(opened);
    setInOutline(false);
  };

  const isEarlier = stage !== active;
  // The active stage's own line leads to `followed` already.
  const others = active.agents.filter((other) => needsHuman(other) && other !== (isEarlier ? followed : agent));
  const elsewhere: Elsewhere[] = [
    ...(isEarlier ? [{ ...active, words: describe(active.state, active.agents), onOpen: shown.follow }] : []),
    ...others.map((other) => ({ ...other, words: describe(other.state, [other]), onOpen: () => open(other) })),
  ];

  const outline = (
    <>
      <Header look={look} title="Run" detail={run.work} />
      <RunOutline look={look} run={run} shown={agent} onOpen={open} />
    </>
  );
  const chat = (
    <>
      <Strip look={look} places={elsewhere} />
      <AgentPane key={agent.id} look={look} workspaceId={workspaceId} agent={agent} openSettings={openSettings} />
    </>
  );
  if (look.layout.compact) {
    if (inOutline) return <View style={{ flex: 1 }}>{outline}</View>;
    const words = describe(agent.state, [agent]);
    return (
      <View style={{ flex: 1 }}>
        <Header look={look} title={agent.name} detail={agent.name === stage.name ? words : `${stage.name} · ${words}`}>
          <BackToRun look={look} onPress={() => setInOutline(true)} />
        </Header>
        {chat}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ width: 290, borderRightWidth: 1, borderColor: colors.border }}>{outline}</View>
      <View style={{ flex: 1 }}>{chat}</View>
    </View>
  );
}

function Header({
  look,
  title,
  detail,
  children,
}: {
  look: Look;
  title: string;
  detail: string;
  children?: ReactNode;
}) {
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
      {children}
      <View style={{ flex: 1 }}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.detail} numberOfLines={1}>
          {detail}
        </Text>
      </View>
    </View>
  );
}

function BackToRun({ look, onPress }: { look: Look; onPress: () => void }) {
  const { colors, touch, text } = useStyles(look);
  return (
    <Pressable
      role="button"
      aria-label="Back to the run"
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", minHeight: touch, paddingRight: 8 }}
    >
      <Icon name="ChevronLeft" size={18} color={colors.accent} />
      <Text style={{ ...text, color: colors.accent }}>Run</Text>
    </Pressable>
  );
}

interface AgentPaneProps {
  look: Look;
  workspaceId: string;
  agent: AgentView;
  openSettings: () => void;
}

function AgentPane({ look, workspaceId, agent, openSettings }: AgentPaneProps) {
  const { colors, padding } = useStyles(look);
  const { name, startedWith, created, failure } = agent;
  if (!created && failure.length === 0) return <Starting look={look} name={name} work={startedWith} />;
  const reasons = failure.length > 0 && <Reasons look={look} reasons={failure} openSettings={openSettings} />;
  if (!created) {
    return (
      <Page look={look} title={`${name} could not be started`}>
        <Work look={look} work={startedWith} />
        {reasons}
      </Page>
    );
  }
  return (
    <View style={{ flex: 1 }}>
      {reasons && (
        <View
          role="alert"
          style={{
            paddingHorizontal: padding,
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
          }}
        >
          {reasons}
        </View>
      )}
      <StageChat look={look} workspaceId={workspaceId} agent={agent} />
    </View>
  );
}

export function Starting({ look, name, work }: { look: Look; name: string; work: string }) {
  return (
    <Page look={look} title={`Starting ${name}…`}>
      <Work look={look} work={work} />
    </Page>
  );
}
