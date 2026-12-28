import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Loading } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { STAGE_NAMES } from "../shared/stages";
import { USAGE, useStart } from "./deliver";
import { Button, Page, useStyles } from "./look";
import { HasRunNotice, RefusedStart } from "./refused-start";
import { Run, Starting } from "./run";
import { RunSummary } from "./run-summary";
import { UnreadableRun } from "./unreadable-run";
import { useRun } from "./use-run";

interface Props extends PluginWorkspacePanelProps {
  openSettings: () => void;
  // The Run tab of another workspace.
  openRun: (workspaceId: string) => void;
}

export function RunTab({ theme, layout, workspaceId, tab, openSettings, openRun }: Props) {
  const look = { theme, layout };
  const styles = useStyles(look);
  const start = useStart(workspaceId);
  const refused = start && start.reasons !== null ? start : null;
  const { run, unreadable, error, tryAgain } = useRun(workspaceId);

  function content() {
    // Also before the first answer about the run, because this page has the typed work.
    if (refused && !run && !unreadable) {
      return <RefusedStart look={look} workspaceId={workspaceId} start={refused} {...{ openSettings, openRun }} />;
    }
    if (error !== null) {
      return (
        <Page look={look} title="Could not load the run">
          <Text style={styles.danger}>{error}</Text>
          <Button look={look} label="Try again" onPress={tryAgain} />
        </Page>
      );
    }
    if (unreadable) {
      return (
        <>
          {refused && <HasRunNotice look={look} workspaceId={workspaceId} work={refused.work} />}
          <UnreadableRun look={look} run={unreadable} openSettings={openSettings} />
        </>
      );
    }
    if (run) {
      return (
        <>
          {/* The same work has its run here, also where only the answer to the start was lost. */}
          {refused && refused.work !== run.work && (
            <HasRunNotice look={look} workspaceId={workspaceId} work={refused.work} />
          )}
          {run.summary && (
            <RunSummary look={look} workspaceId={workspaceId} summary={run.summary} leftovers={run.leftovers} />
          )}
          <Run look={look} workspaceId={workspaceId} run={run} tab={tab} openSettings={openSettings} />
        </>
      );
    }
    if (start) return <Starting look={look} name={STAGE_NAMES.refine} work={start.work} />;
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
