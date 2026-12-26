import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import { startRunRpc } from "../shared/run";
import { type Route, ROUTES } from "../shared/stages";

const USAGE = "/deliver simple <work>";

// A start that this device has asked for and that is no run yet, or didn't become one.
interface Start {
  work: string;
  error: string | null;
}

const starts = new Map<string, Start>();
const listeners = new Set<() => void>();

function setStart(workspaceId: string, start: Start | undefined): void {
  if (start) starts.set(workspaceId, start);
  else starts.delete(workspaceId);
  for (const listener of listeners) listener();
}

export function useStart(workspaceId: string): Start | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => starts.get(workspaceId),
  );
}

export function forgetStart(workspaceId: string): void {
  setStart(workspaceId, undefined);
}

const isRoute = (word: string): word is Route => Object.hasOwn(ROUTES, word);

export function addDeliverCommand(client: PluginClientContext): void {
  client.addSlashCommand({
    name: "deliver",
    description: "Run this work from a first conversation to a pull request",
    argumentHint: "simple <work>",
    context: "workspace",
    onSubmit({ args, workspace, workspaceLayout, rpc }) {
      const [, word = "", rest = ""] = /^(\S*)\s*([^]*)$/.exec(args.trim()) ?? [];
      const route = word.toLowerCase();
      // Paseo has emptied the message box by now and shows an error as a toast, so only a command without a text may end
      // in one.
      if (!args.trim() || (isRoute(route) && !rest)) throw new Error(`Say what to deliver: ${USAGE}`);
      workspaceLayout.open({ panelId: "run" });
      if (!isRoute(route)) {
        setStart(workspace.id, { work: args, error: `The command has to begin with a route: ${USAGE}` });
        return;
      }
      const start = { work: rest, error: null };
      setStart(workspace.id, start);
      // Unless a later command has taken its place.
      const refuse = (error: string) => {
        if (starts.get(workspace.id) === start) setStart(workspace.id, { work: rest, error });
      };
      // A start that worked stays until the tab has the run, which can come after this answer.
      rpc(startRunRpc, { workspaceId: workspace.id, route, work: rest }).then(
        ({ refused }) => refused !== null && refuse(refused),
        (error: unknown) => refuse(error instanceof Error ? error.message : String(error)),
      );
    },
  });
}
