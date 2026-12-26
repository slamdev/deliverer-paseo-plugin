import { usePaseo, useSubscription } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useState } from "react";
import { runSubscription, type RunView, type UnreadableRun } from "../shared/run";
import { isAway, onReconnect } from "./plugin-away";

// The run of a workspace, kept up to date. `undefined` until the server part has answered, `null` without a run. While
// the plugin is away, it stays as it was.
export function useRun(workspaceId: string): {
  run: RunView | null | undefined;
  // Instead of a run that the server part cannot read.
  unreadable: UnreadableRun | undefined;
  error: string | null;
  tryAgain: () => void;
} {
  const paseo = usePaseo();
  const [event, setEvent] = useState<{ run: RunView | null; unreadable?: UnreadableRun }>();
  // The hook subscribes again when it gets another object, and has no other way to be told.
  const [contract, setContract] = useState(runSubscription);
  const tryAgain = useCallback(() => setContract({ ...runSubscription }), []);
  const state = useSubscription(contract, { workspaceId }, setEvent);
  useEffect(() => onReconnect(paseo, tryAgain), [paseo, tryAgain]);
  return {
    run: event?.run,
    unreadable: event?.unreadable,
    error: state.status === "error" && !isAway(state.error) ? state.error.message : null,
    tryAgain,
  };
}
