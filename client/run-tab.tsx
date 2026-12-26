import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState } from "react";
import { Text, View } from "react-native";
import type { RunView } from "../shared/run";
import { ROUTES, STAGE_NAMES } from "../shared/stages";
import { forgetStart, useStart } from "./deliver";
import { Button, type Look, useStyles } from "./look";
import { RunOutline } from "./run-outline";
import { StageChat } from "./stage-chat";
import { useRun } from "./use-run";

interface Props extends PluginWorkspacePanelProps {
  openSettings: () => void;
}

export function RunTab(props: Props) {
  const [attempt, setAttempt] = useState(0);
  // A subscription that has ended begins again only with a new component.
  return <Tab key={attempt} {...props} tryAgain={() => setAttempt(attempt + 1)} />;
}

function Tab({ theme, layout, workspaceId, openSettings, tryAgain }: Props & { tryAgain: () => void }) {
  const look = { theme, layout };
  const styles = useStyles(look);
  const start = useStart(workspaceId);
  const { run, error } = useRun(workspaceId);

  function content() {
    if (start?.error) {
      return (
        <Page look={look} title="The run did not start">
          <Text style={styles.danger}>{start.error}</Text>
          <Work look={look} work={start.work} />
          {run && <Button look={look} label="Show the run" onPress={() => forgetStart(workspaceId)} />}
        </Page>
      );
    }
    if (error !== null) {
      return (
        <Page look={look} title="Could not load the run">
          <Text style={styles.danger}>{error}</Text>
          <Button look={look} label="Try again" onPress={tryAgain} />
        </Page>
      );
    }
    if (run) return <Run look={look} workspaceId={workspaceId} run={run} />;
    if (start) return <Starting look={look} stage={STAGE_NAMES[ROUTES.simple[0]]} work={start.work} />;
    if (run === undefined) return <Loading />;
    return (
      <Page look={look} title="No run here yet">
        <Text style={styles.muted}>Type this in a chat of this workspace to start one: /deliver simple {"<work>"}</Text>
        <Button look={look} label="Open the settings" onPress={openSettings} />
      </Page>
    );
  }

  return <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>{content()}</View>;
}

function Run({ look, workspaceId, run }: { look: Look; workspaceId: string; run: RunView }) {
  const { colors, danger } = useStyles(look);
  const stage = run.stages.findLast(({ agents }) => agents.length > 0);
  const agent = stage?.agents.at(-1);
  // There is a moment between the run and its first agent.
  if (!stage || !agent) return <Starting look={look} stage={run.stages[0]?.name ?? ""} work={run.work} />;
  const { compact } = look.layout;
  return (
    <View style={{ flex: 1, flexDirection: compact ? "column" : "row" }}>
      <View
        style={
          compact
            ? { borderBottomWidth: 1, borderColor: colors.border }
            : { width: 260, borderRightWidth: 1, borderColor: colors.border }
        }
      >
        <RunOutline look={look} run={run} />
      </View>
      <View style={{ flex: 1 }}>
        {agent.error !== null ? (
          <Page look={look} title={`${stage.name} could not be started`}>
            <Text style={danger}>{agent.error}</Text>
            <Work look={look} work={agent.startedWith} />
          </Page>
        ) : agent.created ? (
          <StageChat key={agent.id} look={look} workspaceId={workspaceId} name={stage.name} agent={agent} />
        ) : (
          <Starting look={look} stage={stage.name} work={agent.startedWith} />
        )}
      </View>
    </View>
  );
}

function Starting({ look, stage, work }: { look: Look; stage: string; work: string }) {
  return (
    <Page look={look} title={`Starting ${stage}…`}>
      <Work look={look} work={work} />
    </Page>
  );
}

function Page({ look, title, children }: { look: Look; title: string; children: ReactNode }) {
  const { padding, title: heading } = useStyles(look);
  return (
    <ScrollView contentContainerStyle={{ padding, gap: 12, maxWidth: 720 }}>
      <Text style={heading}>{title}</Text>
      {children}
    </ScrollView>
  );
}

function Work({ look, work }: { look: Look; work: string }) {
  const { card, text } = useStyles(look);
  return (
    <View style={{ ...card, padding: 12 }}>
      <Text style={text} selectable>
        {work}
      </Text>
    </View>
  );
}
