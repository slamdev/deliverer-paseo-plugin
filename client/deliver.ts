import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useSyncExternalStore } from "react";
import type { z } from "zod";
import { caughtCommandsSubscription } from "../shared/deliver";
import { reasonOf } from "../shared/reason-of";
import { type Reason, startRunRpc } from "../shared/run";
import { keepSubscribed } from "./plugin-away";

export const USAGE = "/deliver <work>";

// Paseo opens the draft chat of a new workspace on its own, sometimes only after the server part has caught the command.
const DRAFT_OPENS_WITHIN_MS = 5_000;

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

// Starts the run of a command that was sent on the New workspace screen. The draft tells that it was sent from this app,
// and not from another device of the human.
export function followCaughtCommands(client: PluginClientContext): void {
  function startFromDraft(workspaceId: string, work: string): void {
    const layout = client.workspaceLayout(workspaceId);
    const findDraft = () => layout.get().tabs.find(({ panelId }) => panelId === "paseo/draft");
    function start(draftId: string): void {
      begin((input) => client.rpc(startRunRpc, input), workspaceId, work);
      layout.open({ panelId: "run" });
      layout.close(draftId);
    }
    const draft = findDraft();
    if (draft) return start(draft.id);
    const stopWaiting = layout.subscribe(() => {
      const late = findDraft();
      if (!late) return;
      clearTimeout(timer);
      stopWaiting();
      start(late.id);
    });
    const timer = setTimeout(stopWaiting, DRAFT_OPENS_WITHIN_MS);
  }
  keepSubscribed(client.paseo, () =>
    client.subscribe(caughtCommandsSubscription, {}, ({ workspaceId, work }) => startFromDraft(workspaceId, work)),
  );
}
