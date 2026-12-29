import { AgentChat } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { UnreadableRun as Unreadable } from "../shared/run";
import { Header, type Look, Page, Reasons, useStyles } from "./look";
import { BackToRun } from "./run";

type Agent = Unreadable["agents"][number];

interface Props {
  look: Look;
  run: Unreadable;
  openSettings: () => void;
}

// Why the run cannot be read, with its agents and a chat: side by side, or on a phone by turns.
export function UnreadableRun({ look, run: { reasons, agents }, openSettings }: Props) {
  const { colors, muted } = useStyles(look);
  const [openedId, setOpenedId] = useState<string>();
  const opened = agents.find(({ id }) => id === openedId);
  // The last one that the plugin started, because the run stood there.
  const shown = opened ?? agents.findLast(({ depth }) => depth === 0);
  const { compact } = look.layout;

  const overview = (
    <Page look={look} title="This run cannot be read">
      <Reasons look={look} reasons={reasons} openSettings={openSettings} />
      {shown && (
        <>
          <Text style={muted}>The plugin leaves its file alone. You can carry on by hand in the chats:</Text>
          <View role="list" aria-label="Agents of this run" style={{ gap: 2 }}>
            {agents.map((agent) => (
              <AgentLine
                key={agent.id}
                look={look}
                agent={agent}
                selected={!compact && agent === shown}
                onPress={() => setOpenedId(agent.id)}
              />
            ))}
          </View>
        </>
      )}
    </Page>
  );
  if (!shown || (compact && !opened)) return overview;
  const chat = (
    <View key={shown.id} style={{ flex: 1 }}>
      <AgentChat agentId={shown.id} composer={{ controls: "none", placeholder: `Message ${shown.name}` }} />
    </View>
  );
  if (compact) {
    return (
      <View style={{ flex: 1 }}>
        <Header
          look={look}
          title={shown.name}
          detail="This run cannot be read"
          back={<BackToRun look={look} onPress={() => setOpenedId(undefined)} />}
        />
        {chat}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ width: 340, borderRightWidth: 1, borderColor: colors.border }}>{overview}</View>
      {chat}
    </View>
  );
}

interface AgentLineProps {
  look: Look;
  agent: Agent;
  selected: boolean;
  onPress: () => void;
}

function AgentLine({ look, agent: { name, depth }, selected, onPress }: AgentLineProps) {
  const { colors, touch, text } = useStyles(look);
  return (
    <View role="listitem">
      <Pressable
        role="button"
        // React Native's types lack it.
        {...{ "aria-current": selected }}
        onPress={onPress}
        style={{
          justifyContent: "center",
          minHeight: touch,
          paddingRight: 8,
          paddingLeft: 8 + 16 * depth,
          borderRadius: 8,
          backgroundColor: selected ? colors.surface2 : "transparent",
        }}
      >
        <Text style={text} numberOfLines={1}>
          {name}
        </Text>
      </Pressable>
    </View>
  );
}
