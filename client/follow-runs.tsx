import type { PluginClientContext, PluginWorkspaceRowBadgeItemProps } from "@getpaseo/plugin/client";
import { WorkspaceRowBadge, type WorkspaceRowBadgeProps } from "@getpaseo/plugin/client/ui";
import { useSyncExternalStore } from "react";
import { countQuestions } from "../shared/questions";
import { allRunsSubscription, notificationDataSchema, type Standing } from "../shared/run";
import { STATES } from "./state-words";

function badgeOf({ stage, state, questions }: Standing): WorkspaceRowBadgeProps {
  if (state === "finished") return { label: "PR ready", icon: STATES.finished.icon, tone: "success" };
  if (state === "stopped") return { label: `${stage} stopped`, icon: STATES.stopped.icon, tone: "muted" };
  const open = questions > 0 ? ` · ${countQuestions(questions)}` : "";
  if (state === "failed") return { label: `${stage} failed${open}`, icon: STATES.failed.icon, tone: "danger" };
  if (state === "waiting" || open) {
    return { label: `${stage}${open || " · reply"}`, icon: STATES.waiting.icon, tone: "warning" };
  }
  return { label: stage, icon: STATES.running.icon, tone: "muted" };
}

// What leads the human to a run from anywhere in Paseo: the badge on its workspace, the button in that workspace's
// header, and the notifications.
export function followRuns(client: PluginClientContext): void {
  // By workspace. One subscription for all, because Paseo draws a badge for every workspace in the list.
  let standings = new Map<string, Standing>();
  const listeners = new Set<() => void>();
  const openRunTab = (workspaceId: string) => void client.workspaceLayout(workspaceId).open({ panelId: "run" });

  // Not from the badge: a phone draws the list only while it is open.
  function addMissingButtons(before: Map<string, Standing>): void {
    for (const workspaceId of standings.keys()) {
      if (before.has(workspaceId)) continue;
      client.addHeaderButton({
        id: "run",
        workspaceId,
        button: {
          title: "Open the run",
          icon: "Package",
          label: "Deliverer",
          behavior: { kind: "action", onPress: () => openRunTab(workspaceId) },
        },
      });
    }
  }

  client.subscribe(allRunsSubscription, {}, ({ runs }) => {
    const before = standings;
    standings = new Map(runs.map((standing) => [standing.workspaceId, standing]));
    addMissingButtons(before);
    for (const listener of listeners) listener();
  });

  function Badge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
    const standing = useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      () => standings.get(workspaceId),
    );
    return standing ? <WorkspaceRowBadge {...badgeOf(standing)} /> : null;
  }
  client.addWorkspaceRowBadgeItem({ id: "run", title: "Deliverer", icon: "Package", Component: Badge });

  // Paseo follows the notification's own target when this throws.
  client.onNotificationOpen(({ event, navigation }) => {
    const { workspaceId } = notificationDataSchema.parse(event.data);
    navigation.openWorkspace({ workspaceId });
    openRunTab(workspaceId);
  });
}
