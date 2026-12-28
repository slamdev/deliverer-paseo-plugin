import type { PluginClientContext, PluginSubscriptionHandle } from "@getpaseo/plugin/client";
import { useCallback, useSyncExternalStore } from "react";
import { runSubscription, type RunView, type UnreadableRun } from "../shared/run";
import { isAway, onReconnect } from "./plugin-away";

// The run of a workspace, kept up to date. `undefined` until the server part has answered, `null` without a run. While
// the plugin is away, it stays as it was.
interface Seen {
  run: RunView | null | undefined;
  // Instead of a run that the server part cannot read.
  unreadable?: UnreadableRun | undefined;
  error: string | null;
}

interface Shared {
  seen: Seen;
  listeners: Set<() => void>;
  tryAgain: () => void;
  end: () => void;
}

const NOTHING: Seen = { run: undefined, error: null };

let client: PluginClientContext | undefined;
// By workspace. The Run tab and every card in its chats share one, because the server part sends each the whole run after
// every letter of an answer.
const shared = new Map<string, Shared>();

export function shareRuns(from: PluginClientContext): void {
  client = from;
}

function follow(from: PluginClientContext, workspaceId: string): Shared {
  let current: PluginSubscriptionHandle | undefined;
  const following: Shared = { seen: NOTHING, listeners: new Set(), tryAgain, end };

  function show(seen: Seen): void {
    following.seen = seen;
    for (const listener of following.listeners) listener();
  }

  function fail(error: Error): void {
    if (!isAway(error)) show({ ...following.seen, error: error.message });
  }

  function tryAgain(): void {
    current?.();
    if (following.seen.error !== null) show({ ...following.seen, error: null });
    const own = from.subscribe(runSubscription, { workspaceId }, (event) => show({ ...event, error: null }), {
      onClosed: ({ error }) => error && fail(error),
    });
    current = own;
    own.ready.catch((error: Error) => {
      if (current === own) fail(error);
    });
  }

  const stopWatching = onReconnect(from.paseo, tryAgain);
  function end(): void {
    stopWatching();
    current?.();
    current = undefined;
  }

  tryAgain();
  return following;
}

export function useRun(workspaceId: string): Seen & { tryAgain: () => void } {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!client) throw new Error("The plugin's client part has not started");
      const following = shared.get(workspaceId) ?? follow(client, workspaceId);
      shared.set(workspaceId, following);
      following.listeners.add(listener);
      return () => {
        following.listeners.delete(listener);
        if (following.listeners.size > 0) return;
        following.end();
        shared.delete(workspaceId);
      };
    },
    [workspaceId],
  );
  const seen = useSyncExternalStore(subscribe, () => shared.get(workspaceId)?.seen ?? NOTHING);
  const tryAgain = useCallback(() => shared.get(workspaceId)?.tryAgain(), [workspaceId]);
  return { ...seen, tryAgain };
}
