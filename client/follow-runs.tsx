import {
  type PluginButtonContentProps,
  type PluginClientContext,
  type PluginHostNavigationActions,
  type PluginWorkspaceRowBadgeItemProps,
  useWorkspace,
} from "@getpaseo/plugin/client";
import { WorkspaceRowBadge, type WorkspaceRowBadgeProps } from "@getpaseo/plugin/client/ui";
import { useEffect, useSyncExternalStore } from "react";
import { countQuestions } from "../shared/questions";
import { allRunsSubscription, nameOfEnd, notificationDataSchema, type Standing } from "../shared/run";
import { onReconnect } from "./plugin-away";
import { lookOfEnd, STATES } from "./state-words";

function badgeOf({ stage, state, ending, questions }: Standing): WorkspaceRowBadgeProps {
  if (state === "finished") {
    const { icon, tone } = lookOfEnd(ending);
    return { label: nameOfEnd(ending), icon, tone };
  }
  if (state === "stopped") return { label: `${stage} stopped`, icon: STATES.stopped.icon, tone: "muted" };
  const open = questions > 0 ? ` · ${countQuestions(questions)}` : "";
  if (state === "failed") return { label: `${stage} failed${open}`, icon: STATES.failed.icon, tone: "danger" };
  if (state === "waiting" || open) {
    return { label: `${stage}${open || " · reply"}`, icon: STATES.waiting.icon, tone: "warning" };
  }
  return { label: stage, icon: STATES.running.icon, tone: "muted" };
}

const openRunTab = (client: PluginClientContext, workspaceId: string) =>
  void client.workspaceLayout(workspaceId).open({ panelId: "run" });

// Opens a run from any other workspace.
export function openRun(
  client: PluginClientContext,
  // Older versions of the app lack it.
  navigation: Pick<PluginHostNavigationActions, "openWorkspace"> | undefined,
  workspaceId: string,
): void {
  navigation?.openWorkspace({ workspaceId });
  openRunTab(client, workspaceId);
}

function ChildBadge({ runWorkspaceId }: { runWorkspaceId: string }) {
  // None once the human has archived it.
  const name = useWorkspace(runWorkspaceId, (workspace) => workspace.name);
  return <WorkspaceRowBadge label={name ? `Part of ${name}` : "Part of a run"} icon="Package" tone="muted" />;
}

// What leads the human to a run from anywhere in Paseo: the badge on its workspace, the button in that workspace's
// header, and the notifications.
export function followRuns(client: PluginClientContext): void {
  // By workspace. One subscription for all, because Paseo draws a badge for every workspace in the list.
  let standings = new Map<string, Standing>();
  // The workspace of its run, by child workspace.
  let runOfChild = new Map<string, string>();
  const listeners = new Set<() => void>();

  // Paseo gives a way to other workspaces to what a button shows, and not to its press. So this only goes there.
  function OpenRunOfChild({ workspaceId, navigation }: PluginButtonContentProps) {
    useEffect(() => {
      const run = runOfChild.get(workspaceId);
      if (run) openRun(client, navigation, run);
    }, [workspaceId, navigation]);
    return null;
  }

  // Not from the badge: a phone draws the list only while it is open.
  const withButton = new Set<string>();
  function addMissingButtons(): void {
    for (const workspaceId of [...standings.keys(), ...runOfChild.keys()]) {
      if (withButton.has(workspaceId)) continue;
      withButton.add(workspaceId);
      client.addHeaderButton({
        id: "run",
        workspaceId,
        button: {
          title: "Open the run",
          icon: "Package",
          label: "Deliverer",
          behavior: standings.has(workspaceId)
            ? { kind: "action", onPress: () => openRunTab(client, workspaceId) }
            : { kind: "popover", Content: OpenRunOfChild },
        },
      });
    }
  }

  function followStandings() {
    const subscription = client.subscribe(allRunsSubscription, {}, ({ runs, isChange }) => {
      if (!isChange) standings = new Map();
      for (const standing of runs) standings.set(standing.workspaceId, standing);
      runOfChild = new Map(
        [...standings.values()].flatMap((run) => (run.childWorkspaces ?? []).map((id) => [id, run.workspaceId])),
      );
      addMissingButtons();
      for (const listener of listeners) listener();
    });
    // Refused while the plugin is away.
    subscription.ready.catch(() => {});
    return subscription;
  }
  let unfollow = followStandings();
  onReconnect(client.paseo, () => {
    unfollow();
    unfollow = followStandings();
  });

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function Badge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
    const standing = useSyncExternalStore(subscribe, () => standings.get(workspaceId));
    const run = useSyncExternalStore(subscribe, () => runOfChild.get(workspaceId));
    if (standing) return <WorkspaceRowBadge {...badgeOf(standing)} />;
    return run ? <ChildBadge runWorkspaceId={run} /> : null;
  }
  client.addWorkspaceRowBadgeItem({ id: "run", title: "Deliverer", icon: "Package", Component: Badge });

  // Paseo follows the notification's own target when this throws.
  client.onNotificationOpen(({ event, navigation }) => {
    const { workspaceId } = notificationDataSchema.parse(event.data);
    openRun(client, navigation, workspaceId);
  });
}
