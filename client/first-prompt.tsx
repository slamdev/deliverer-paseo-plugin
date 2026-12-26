import type { PluginClientContext, PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Text, View } from "react-native";
import { z } from "zod";
import { isFirstPrompt } from "../shared/first-prompt";
import { Button, useStyles } from "./look";
import { useRun } from "./use-run";

const KIND = "first-prompt";
const VERSION = 1;
const schema = z.object({ text: z.string() });

export function foldFirstPrompts(client: PluginClientContext): void {
  client.addTimelineTransformer({
    id: KIND,
    query: { itemType: "user_message" },
    transform({ item: { text } }) {
      if (!isFirstPrompt(text)) return undefined;
      return { items: [{ type: "plugin", kind: KIND, version: VERSION, data: { text } }] };
    },
  });
  client.addTimelineRenderer({ kind: KIND, version: VERSION, schema, Component: FirstPrompt });
}

// Paseo tells the card its agent but not the transformer above, so the card looks the stage and its input up in the run.
function FirstPrompt({ item, agentId, workspaceId, ...look }: PluginTimelineItemProps<z.infer<typeof schema>>) {
  const styles = useStyles(look);
  const [open, setOpen] = useState(false);
  const { run } = useRun(workspaceId ?? "");
  const stage = run?.stages.find(({ agents }) => agents.some(({ id }) => id === agentId));
  const startedWith = stage?.agents.find(({ id }) => id === agentId)?.startedWith;
  return (
    <View style={{ ...styles.card, padding: 12, gap: 8 }}>
      <Text style={styles.detail}>{stage?.name ?? "This agent"} started with</Text>
      {startedWith !== undefined && (
        <Text style={styles.text} selectable>
          {startedWith}
        </Text>
      )}
      <Button look={look} label={`${open ? "Hide" : "Show"} the full prompt`} onPress={() => setOpen(!open)} />
      {open && (
        <Text style={styles.detail} selectable>
          {item.data.text}
        </Text>
      )}
    </View>
  );
}
