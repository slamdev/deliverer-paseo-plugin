import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import type { RunView } from "../shared/run";
import { ROUTES, STAGE_NAMES } from "../shared/stages";
import { USAGE, useStart } from "./deliver";
import { Button, type Look, Page, Reasons, useStyles, Work } from "./look";
import { HasRunNotice, RefusedStart } from "./refused-start";
import { RunOutline } from "./run-outline";
import { RunSummary } from "./run-summary";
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
  // A start without a route waits for the human too.
  const refused = start && (start.route === null || start.reasons !== null) ? start : null;
  const { run, error } = useRun(workspaceId);

  function content() {
    // Also before the first answer about the run, because this page has the typed work.
    if (refused && !run) {
      return <RefusedStart look={look} workspaceId={workspaceId} start={refused} openSettings={openSettings} />;
    }
    if (error !== null) {
      return (
        <Page look={look} title="Could not load the run">
          <Text style={styles.danger}>{error}</Text>
          <Button look={look} label="Try again" onPress={tryAgain} />
        </Page>
      );
    }
    if (run) {
      return (
        <>
          {refused && <HasRunNotice look={look} workspaceId={workspaceId} work={refused.work} />}
          {run.summary && <RunSummary look={look} workspaceId={workspaceId} summary={run.summary} />}
          <Run look={look} workspaceId={workspaceId} run={run} openSettings={openSettings} />
        </>
      );
    }
    if (start?.route) return <Starting look={look} stage={STAGE_NAMES[ROUTES[start.route][0]]} work={start.work} />;
    if (run === undefined) return <Loading />;
    return (
      <Page look={look} title="No run here yet">
        <Text style={styles.muted}>Type this in a chat of this workspace to start one: {USAGE}</Text>
        <Button look={look} label="Open the settings" onPress={openSettings} />
      </Page>
    );
  }

  return <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>{content()}</View>;
}

interface RunProps {
  look: Look;
  workspaceId: string;
  run: RunView;
  openSettings: () => void;
}

function Run({ look, workspaceId, run, openSettings }: RunProps) {
  const { colors, padding } = useStyles(look);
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
        {agent.created ? (
          <>
            {agent.failure.length > 0 && (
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
                <Reasons look={look} reasons={agent.failure} openSettings={openSettings} />
              </View>
            )}
            <StageChat key={agent.id} look={look} workspaceId={workspaceId} name={stage.name} agent={agent} />
          </>
        ) : agent.failure.length > 0 ? (
          <Page look={look} title={`${stage.name} could not be started`}>
            <Work look={look} work={agent.startedWith} />
            <Reasons look={look} reasons={agent.failure} openSettings={openSettings} />
          </Page>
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
