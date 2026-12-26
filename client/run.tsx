import type { PluginTab } from "@getpaseo/plugin/client";
import { AgentChat, Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { AgentView, ChildView, RunView, StageView } from "../shared/run";
import { Header, type Look, Page, Reasons, useStyles, Work } from "./look";
import { RunHeader } from "./run-header";
import { RunOutline } from "./run-outline";
import { needsHuman, useShownAgent } from "./shown-agent";
import { StageChat } from "./stage-chat";
import { describe, describeAgent } from "./state-words";
import { type Elsewhere, StoppedStrip, Strip } from "./strip";

interface Props {
  look: Look;
  workspaceId: string;
  run: RunView;
  tab: PluginTab;
  openSettings: () => void;
}

const countCurrent = ({ agents }: StageView) => agents.filter(({ replaced }) => !replaced).length;

// The run outline and a chat: side by side, or on a phone by turns.
export function Run({ look, workspaceId, run, tab, openSettings }: Props) {
  const { colors } = useStyles(look);
  const shown = useShownAgent(run, tab);
  // Only a choice of several agents is worth a look at the outline before the chat.
  const [inOutline, setInOutline] = useState(shown !== null && !shown.opened && countCurrent(shown.active) > 1);
  // There is a moment between the run and its first agent.
  if (!shown) return <Starting look={look} name={run.stages[0]?.name ?? ""} work={run.work} />;
  const { stage, agent, child, active, followed } = shown;
  const inChat = child ?? agent;
  const open = (opened: AgentView | ChildView) => {
    shown.open(opened);
    setInOutline(false);
  };

  // The run goes on elsewhere.
  const isAside = stage !== active || agent.replaced;
  // The active stage's own line leads to `followed` already.
  const others = run.stages
    .flatMap(({ agents }) => agents)
    .filter(
      (other) =>
        // One that has finished can still ask again, for example after a changed answer.
        (needsHuman(other) || (other.round && !other.replaced)) &&
        other !== inChat &&
        !(isAside && other === followed) &&
        // Without questions of its own, it waits for the prompt that the child agent shows here.
        !(other === agent && other.state === "waiting" && !other.round && child?.state === "waiting"),
    );
  // One that failed is for the agent that started it.
  const children = active.agents
    .flatMap((one) => one.children)
    .filter((other) => other.state === "waiting" && other !== inChat);
  const elsewhere: Elsewhere[] = [
    ...(isAside ? [{ ...active, words: describe(active.state, active.agents), onOpen: shown.follow }] : []),
    ...others.map((other) => ({ ...other, words: describe(other.state, [other]), onOpen: () => open(other) })),
    ...children.map((other) => ({ ...other, words: describe(other.state, []), onOpen: () => open(other) })),
  ];

  const stopped = run.stopped && <StoppedStrip look={look} workspaceId={workspaceId} {...run.stopped} />;
  const outline = (
    <>
      <RunHeader look={look} workspaceId={workspaceId} run={run} />
      {look.layout.compact && stopped}
      <RunOutline look={look} run={run} shown={inChat} onOpen={open} />
    </>
  );
  const chat = (
    <>
      {stopped}
      <Strip look={look} places={elsewhere} />
      {child ? (
        <View key={child.id} style={{ flex: 1 }}>
          <AgentChat agentId={child.id} composer={{ controls: "none", placeholder: `Message ${child.name}` }} />
        </View>
      ) : (
        <AgentPane key={agent.id} look={look} workspaceId={workspaceId} agent={agent} openSettings={openSettings} />
      )}
    </>
  );
  if (look.layout.compact) {
    if (inOutline) return <View style={{ flex: 1 }}>{outline}</View>;
    const { name } = inChat;
    const words = child ? describe(child.state, []) : describeAgent(agent);
    return (
      <View style={{ flex: 1 }}>
        <Header
          look={look}
          title={name}
          detail={name === stage.name ? words : `${stage.name} · ${words}`}
          back={<BackToRun look={look} onPress={() => setInOutline(true)} />}
        />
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

export function BackToRun({ look, onPress }: { look: Look; onPress: () => void }) {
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
  const { colors, padding, muted } = useStyles(look);
  const { name, startedWith, created, failure, setByHand } = agent;
  if (!created && setByHand) {
    return (
      <Page look={look} title={`${name} was set by hand`}>
        <Work look={look} work={startedWith} />
        <Text style={muted}>No agent has worked on it, so there is no chat.</Text>
      </Page>
    );
  }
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
