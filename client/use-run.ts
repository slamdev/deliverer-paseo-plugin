import { useSubscription } from "@getpaseo/plugin/client";
import { useState } from "react";
import { type RunView, runSubscription } from "../shared/run";

// The run of a workspace, kept up to date. `undefined` until the server part has answered, `null` without a run.
export function useRun(workspaceId: string): { run: RunView | null | undefined; error: string | null } {
  const [run, setRun] = useState<RunView | null>();
  const state = useSubscription(runSubscription, { workspaceId }, (event) => setRun(event.run));
  return { run, error: state.status === "error" ? state.error.message : null };
}
