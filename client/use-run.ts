import { useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { runSubscription, type RunView, type UnreadableRun } from "../shared/run";

// The run of a workspace, kept up to date. `undefined` until the server part has answered, `null` without a run.
export function useRun(workspaceId: string): {
  run: RunView | null | undefined;
  // Instead of a run that the server part cannot read.
  unreadable: UnreadableRun | undefined;
  error: string | null;
} {
  const [event, setEvent] = useState<{ run: RunView | null; unreadable?: UnreadableRun }>();
  const state = useSubscription(runSubscription, { workspaceId }, setEvent);
  return {
    run: event?.run,
    unreadable: event?.unreadable,
    error: state.status === "error" ? state.error.message : null,
  };
}
