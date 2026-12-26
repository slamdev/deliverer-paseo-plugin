import { Markdown, ScrollView } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import type { Summary } from "../shared/run";
import { type Look, useStyles } from "./look";

// Titles and references come from agents, and may hold what means something in Markdown.
const plain = (text: string) => text.replace(/[!-/:-@[-`{-~]/g, "\\$&");
const link = (target: string, text = target) => `[${plain(text)}](<${target}>)`;
const isAddress = (reference: string) => /^https?:/.test(reference);

function toMarkdown({ root, pr, branch, briefing, map, spec, tickets }: Summary): string {
  // Whole paths, because Paseo looks for a relative one below the workspace's folder and opens none above it.
  const linkIssue = (reference: string, text = reference) =>
    link(isAddress(reference) ? reference : `${root}/${reference}`, text);
  return [
    pr === null ? `- **Branch:** \`${branch}\`` : `- **PR:** ${link(pr)}`,
    ...(briefing === null ? [] : [`- **Briefing:** ${linkIssue(briefing)}`]),
    ...(map === null ? [] : [`- **Map:** ${linkIssue(map)}`]),
    `- **Spec:** ${linkIssue(spec)}`,
    "- **Tickets:**",
    ...tickets.map(({ reference, title }) => `  - ${linkIssue(reference, title)}`),
  ].join("\n");
}

// Above a finished run: where everything is that it produced.
export function RunSummary({ look, workspaceId, summary }: { look: Look; workspaceId: string; summary: Summary }) {
  const { colors, padding, title } = useStyles(look);
  return (
    <View style={{ maxHeight: "35%", borderBottomWidth: 1, borderColor: colors.border }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: padding, paddingVertical: 12, gap: 8 }}>
        <Text style={title}>The run is finished</Text>
        {/* Paseo's own, because it opens a file of the workspace too. */}
        <Markdown workspace={workspaceId}>{toMarkdown(summary)}</Markdown>
      </ScrollView>
    </View>
  );
}
