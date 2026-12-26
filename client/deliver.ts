import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import type { z } from "zod";
import { type Reason, startRunRpc } from "../shared/run";
import { type Route, ROUTE_NAMES, ROUTES } from "../shared/stages";

export const USAGE = "/deliver simple <work> or /deliver complex <work>";

// A start that this device has asked for, and that is no run yet or didn't become one.
export interface Start {
  // `null` as long as the human has named none that exists.
  route: Route | null;
  work: string;
  // Why it was refused. `null` until the server part has answered.
  reasons: Reason[] | null;
}

type StartRun = (input: z.input<typeof startRunRpc.input>) => Promise<z.output<typeof startRunRpc.output>>;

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

export function begin(startRun: StartRun, workspaceId: string, route: Route, work: string): void {
  const start: Start = { route, work, reasons: null };
  setStart(workspaceId, start);
  // Unless a later command has taken its place.
  const refuse = (reasons: Reason[]) => {
    if (starts.get(workspaceId) === start) setStart(workspaceId, { ...start, reasons });
  };
  startRun({ workspaceId, route, work }).then(
    // A start that worked stays until the tab has the run, which can come after this answer.
    ({ reasons }) => reasons.length > 0 && refuse(reasons),
    (error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      refuse([{ title: "The plugin could not check or start the run", detail, inSettings: false }]);
    },
  );
}

export const isRoute = (word: string): word is Route => Object.hasOwn(ROUTES, word);

export function addDeliverCommand(client: PluginClientContext): void {
  client.addSlashCommand({
    name: "deliver",
    description: "Run this work from a first conversation to a pull request",
    argumentHint: "simple|complex <work>",
    context: "workspace",
    onSubmit({ args, workspace, workspaceLayout, rpc }) {
      const typed = args.trim();
      const [, word = "", rest = ""] = /^(\S*)\s*([^]*)$/.exec(typed) ?? [];
      const route = word.toLowerCase();
      // Another first word belongs to the work.
      const work = Object.hasOwn(ROUTE_NAMES, route) ? rest : typed;
      // Paseo has emptied the message box by now and shows an error as a toast, so only a command without a text may end
      // in one.
      if (!work) throw new Error(`Say what to deliver: ${USAGE}`);
      if (isRoute(route)) begin((input) => rpc(startRunRpc, input), workspace.id, route, work);
      else setStart(workspace.id, { route: null, work, reasons: null });
      workspaceLayout.open({ panelId: "run" });
    },
  });
}
