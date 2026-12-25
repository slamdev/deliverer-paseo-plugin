// Throwaway probe: one form, shown in a timeline row, in the chat's footer, or in the panel around an embedded chat.
import {
  type PluginChatFooterItemProps,
  type PluginTimelineItemProps,
  type PluginWorkspacePanelProps,
  useAgent,
  useAgents,
  useRpc,
} from "@getpaseo/plugin/client";
import { AgentChat, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { answerRpc, ASK_KEY, askSchema, type Ask } from "../shared/ask";

type Look = Pick<PluginChatFooterItemProps, "theme" | "layout">;

function useAsk(agentId: string): Ask | undefined {
  const raw = useAgent(agentId, (agent) => agent.metadata?.[ASK_KEY]);
  return askSchema.safeParse(raw).data;
}

export function AskForm({ ask, agentId, theme, layout, where }: Look & { ask: Ask; agentId: string; where: string }) {
  const answer = useRpc(answerRpc);
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [typed, setTyped] = useState<Record<number, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { colors } = theme;
  const text = { color: colors.foreground, fontSize: 14 };
  const muted = { color: colors.foregroundMuted, fontSize: 12 };
  if (ask.status === "answered") {
    return (
      <View style={{ gap: 4, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
        {ask.questions.map(({ question }, i) => (
          <Text key={question} style={muted}>
            {i + 1}. {question} <Text style={text}>{ask.answers?.[i]}</Text>
          </Text>
        ))}
      </View>
    );
  }
  const submit = async () => {
    setBusy(true);
    try {
      const answers = ask.questions.map(({ options }, i) => {
        const option = picked[i] === undefined ? undefined : options[picked[i]]?.label;
        return [option, typed[i]].filter(Boolean).join(" - ");
      });
      await answer({ agentId, id: ask.id, answers });
    } catch (cause) {
      setError(String(cause));
    }
    setBusy(false);
  };
  return (
    <View
      testID={`ask-${where}`}
      style={{
        gap: 16,
        padding: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      {ask.questions.map(({ question, options, recommended }, i) => (
        <View key={question} style={{ gap: 6 }}>
          <Text style={text}>
            {i + 1}. {question}
          </Text>
          {options.map(({ label, detail }, at) => (
            <Pressable
              key={label}
              accessibilityRole="radio"
              aria-checked={picked[i] === at}
              onPress={() => setPicked({ ...picked, [i]: at })}
              style={{
                minHeight: layout.compact ? 44 : 32,
                justifyContent: "center",
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: picked[i] === at ? colors.foreground : colors.border,
              }}
            >
              <Text style={text}>
                {label}
                {recommended === at ? <Text style={muted}> (recommended)</Text> : null}
              </Text>
              {detail ? <Text style={muted}>{detail}</Text> : null}
            </Pressable>
          ))}
          <TextInput
            accessibilityLabel={`Own answer ${i + 1}`}
            placeholder="Own answer or a remark"
            placeholderTextColor={colors.foregroundMuted}
            onChangeText={(value) => setTyped((all) => ({ ...all, [i]: value }))}
            style={{
              ...text,
              minHeight: layout.compact ? 44 : 32,
              paddingHorizontal: 10,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          />
        </View>
      ))}
      {error ? <Text style={{ color: colors.statusDanger }}>{error}</Text> : null}
      <Pressable
        accessibilityRole="button"
        disabled={busy}
        onPress={submit}
        style={{
          minHeight: layout.compact ? 44 : 32,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 6,
          backgroundColor: colors.foreground,
        }}
      >
        <Text style={{ color: colors.surface0, fontSize: 14 }}>Send answers</Text>
      </Pressable>
    </View>
  );
}

export function AskRow({ item, agentId, theme, layout }: PluginTimelineItemProps<Ask>) {
  const ask = item.data;
  if (ask.surface === "row" || ask.status === "answered") {
    return <AskForm ask={ask} agentId={agentId} theme={theme} layout={layout} where="row" />;
  }
  return <Text style={{ color: theme.colors.foregroundMuted }}>Asked {ask.questions.length} questions</Text>;
}

export function AskFooter({ agentId, theme, layout }: PluginChatFooterItemProps) {
  const ask = useAsk(agentId);
  if (ask?.surface !== "footer" || ask.status !== "open") return null;
  return (
    <View style={{ marginTop: 8 }}>
      <AskForm ask={ask} agentId={agentId} theme={theme} layout={layout} where="footer" />
    </View>
  );
}

export function AskPanel({ theme, layout, workspaceId }: PluginWorkspacePanelProps) {
  const agents = useAgents({ where: (agent) => agent.workspaceId === workspaceId });
  const [chosen, setChosen] = useState<string>();
  const agentId = chosen ?? agents[0]?.id;
  if (!agentId) return <Text style={{ color: theme.colors.foreground }}>No agents</Text>;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <ScrollView horizontal style={{ flexGrow: 0 }}>
        {agents.map(({ id }) => (
          <AgentButton key={id} id={id} chosen={id === agentId} theme={theme} onPress={() => setChosen(id)} />
        ))}
      </ScrollView>
      <View style={{ flex: 1 }}>
        <AgentChat key={agentId} agentId={agentId} composer={{ controls: "none" }} />
      </View>
      <PanelForm agentId={agentId} theme={theme} layout={layout} />
    </View>
  );
}

function PanelForm({ agentId, theme, layout }: Look & { agentId: string }) {
  const ask = useAsk(agentId);
  if (ask?.surface !== "panel" || ask.status !== "open") return null;
  return (
    <ScrollView style={{ maxHeight: "50%", flexGrow: 0 }} contentContainerStyle={{ padding: 12 }}>
      <AskForm ask={ask} agentId={agentId} theme={theme} layout={layout} where="panel" />
    </ScrollView>
  );
}

function AgentButton({
  id,
  chosen,
  theme,
  onPress,
}: Pick<Look, "theme"> & { id: string; chosen: boolean; onPress: () => void }) {
  const title = useAgent(id, (agent) => agent.title);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={{ padding: 12 }}>
      <Text style={{ color: chosen ? theme.colors.foreground : theme.colors.foregroundMuted }}>{title ?? id}</Text>
    </Pressable>
  );
}
