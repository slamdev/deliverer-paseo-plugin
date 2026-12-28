import { Icon, Markdown, ScrollView } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { ENDING_NAMES, type Leftovers, type Summary } from "../shared/run";
import { type Look, useStyles } from "./look";
import { lookOfEnd } from "./state-words";

// Titles and references come from agents, and may hold what means something in Markdown.
const plain = (text: string) => text.replace(/[!-/:-@[-`{-~]/g, "\\$&");
const link = (target: string, text = target) => `[${plain(text)}](<${target}>)`;
const isAddress = (reference: string) => /^https?:/.test(reference);

const nameLeftovers = ({ workspaces, branches }: Leftovers): string[] => [
  ...(branches.length > 0
    ? [`- **Branches not merged into the run's:** ${branches.map((branch) => `\`${branch}\``).join(", ")}`]
    : []),
  ...(workspaces.length > 0 ? ["- **Workspaces that were not cleared:**"] : []),
  // Git says why in several lines, which would end the list.
  ...workspaces.map(({ directory, why }) => `  - \`${directory}\`: ${plain(why.replace(/\s+/g, " "))}`),
];

function toMarkdown({ root, pr, branch, briefing, map, spec, tickets }: Summary, leftovers?: Leftovers): string {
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
    ...(leftovers ? nameLeftovers(leftovers) : []),
  ].join("\n");
}

interface Props {
  look: Look;
  workspaceId: string;
  summary: Summary;
  leftovers?: Leftovers | undefined;
}

// Above a finished run: how it ended, and where everything is that it produced.
export function RunSummary({ look, workspaceId, summary, leftovers }: Props) {
  const { colors, padding, title } = useStyles(look);
  const { ending } = summary;
  const { icon, color } = lookOfEnd(ending);
  return (
    <View style={{ maxHeight: "35%", borderBottomWidth: 1, borderColor: colors.border }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: padding, paddingVertical: 12, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name={icon} size={16} color={colors[color]} />
          <Text style={{ ...title, flex: 1 }}>{ending ? ENDING_NAMES[ending] : "The run is finished"}</Text>
        </View>
        {/* Paseo's own, because it opens a file of the workspace too. */}
        <Markdown workspace={workspaceId}>{toMarkdown(summary, leftovers)}</Markdown>
      </ScrollView>
    </View>
  );
}
