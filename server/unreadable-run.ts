import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { reasonOf } from "../shared/reason-of";
import type { Reason, UnreadableRun } from "../shared/run";
import { agentText } from "./agent-texts";
import { PARENT } from "./child-agents";
import { listByLabels, type PaseoAgents } from "./paseo-agents";
import { RUN_LABEL } from "./start-agents";

type Paseo = PluginServerContext["paseo"];
type ListedAgent = UnreadableRun["agents"][number];

// What the agents of an unreadable run get instead of the tools that would change it. They take any fields, because an
// agent may know those of another version.
export const refusingTools = ["deliverer_ask", "deliverer_report"].map((name) =>
  defineAgentTool({
    name,
    description: agentText("tools/unreadable-run"),
    input: z.looseObject({}),
    execute: () => ({
      isError: true,
      text: "Not stored: the plugin cannot read this run at the moment. End your turn.",
    }),
  }),
);

// The agents with these labels in the order they were created, each before its child agents. Paseo removes a child
// agent's label when its parent is archived and the child is in another workspace, so such a one is missing.
async function listAgents(paseo: Paseo, labels: Record<string, string>, depth = 0): Promise<ListedAgent[]> {
  const found = (await listByLabels(paseo, labels)).map(async ({ id, title }) => [
    { id, name: title ?? "Agent", depth },
    ...(await listAgents(paseo, { [PARENT]: id }, depth + 1)),
  ]);
  return (await Promise.all(found)).flat();
}

// Sends what there is to show, at the start and when another agent may have joined.
export function watchUnreadableRun(
  paseo: Paseo,
  agents: PaseoAgents,
  workspaceId: string,
  why: Reason,
  send: (run: UnreadableRun) => void,
): () => void {
  const known = new Set<string>();
  // Of two lists that are under way, only the later one counts.
  let latest = 0;
  async function look(): Promise<void> {
    const current = ++latest;
    let run: UnreadableRun = { reasons: [why], agents: [] };
    try {
      run.agents = await listAgents(paseo, { [RUN_LABEL]: workspaceId });
    } catch (error) {
      const detail = reasonOf(error);
      const title = "Paseo could not list the agents of this run";
      run = { ...run, reasons: [why, { title, detail, inSettings: false }] };
    }
    if (current !== latest) return;
    run.agents.forEach(({ id }) => known.add(id));
    send(run);
  }
  void look();
  const stop = agents.subscribe((agentId) => {
    // Paseo tells of every agent on the machine, and most are of no run. Each is worth one look.
    if (known.has(agentId)) return;
    known.add(agentId);
    void look();
  });
  return () => {
    latest = 0;
    stop();
  };
}
