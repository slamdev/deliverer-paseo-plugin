import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import type { z } from "zod";
import { reasonOf } from "../shared/reason-of";
import { caughtStartsSubscription, type Reason, startRunRpc } from "../shared/run";

export const USAGE = "/deliver <work>";

// A start that this page has asked for. An accepted one stays until the Run tab has its run, which can come after the
// answer.
export interface Start {
  work: string;
  // "lost" is a call that failed. The server part can have started the run all the same.
  state: "asked" | "accepted" | "refused" | "lost";
  // Why there is no run, as far as this page knows.
  reasons: Reason[];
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

export function begin(startRun: StartRun, workspaceId: string, work: string): void {
  const start: Start = { work, state: "asked", reasons: [] };
  setStart(workspaceId, start);
  // Unless a later command has taken its place.
  const note = (state: Start["state"], reasons: Reason[]) => {
    if (starts.get(workspaceId) === start) setStart(workspaceId, { work, state, reasons });
  };
  startRun({ workspaceId, work }).then(
    ({ reasons }) => note(reasons.length > 0 ? "refused" : "accepted", reasons),
    (error: unknown) => {
      const detail = reasonOf(error);
      note("lost", [{ title: "The plugin could not check or start the run", detail, inSettings: false }]);
    },
  );
}

export function addDeliverCommand(client: PluginClientContext): void {
  client.addSlashCommand({
    name: "deliver",
    // Paseo's menu cuts it off after one line, about 75 characters on a wide window.
    description: "Take this work to a PR. Attach files in Refine's chat, once it has started.",
    argumentHint: "<work>",
    context: "workspace",
    onSubmit({ args, workspace, workspaceLayout, rpc }) {
      const work = args.trim();
      // Paseo has emptied the message box by now and shows an error as a toast, so only a command without a text may end
      // in one.
      if (!work) throw new Error(`Say what to deliver: ${USAGE}`);
      begin((input) => rpc(startRunRpc, input), workspace.id, work);
      workspaceLayout.open({ panelId: "run" });
    },
  });
}

export function followCaught(client: PluginClientContext): void {
  client.subscribe(caughtStartsSubscription, {}, ({ workspaceId, work, reasons }) => {
    const layout = client.workspaceLayout(workspaceId);
    const state = reasons === null ? "asked" : reasons.length > 0 ? "refused" : "accepted";
    let tries = 0;
    const show = () => {
      const drafts = layout.get().tabs.filter((tab) => tab.panelId === "paseo/draft");
      console.error("PROTO layout", tries, JSON.stringify(layout.get().tabs));
      if (drafts.length === 0) {
        if (tries++ < 20) setTimeout(show, 250);
        return;
      }
      setStart(workspaceId, { work, state, reasons: reasons ?? [] });
      layout.open({ panelId: "run" });
      for (const { id } of drafts) layout.close(id);
    };
    if (reasons === null) show();
    else if (starts.has(workspaceId)) setStart(workspaceId, { work, state, reasons });
  });
}
