// PROTOTYPE, throwaway: made-up runs, and a rough /deliver that really starts one.
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  PROMPT_START,
  RUN_KEY,
  runSchema,
  STAGES,
  startRpc,
  type Route,
  type Run,
  type Stage,
} from "../shared/prototype-run";
import { demoRuns, skillText, stageScript, type DemoAgent } from "./prototype-demo";

type Paseo = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1]["paseo"];

// A work text with this mark runs the same path with a real Claude.
const isReal = (input: string) => input.includes("[claude]");
const log = (event: string, data: unknown) => console.log(`[run] ${event}`, JSON.stringify(data));

let queue: Promise<unknown> = Promise.resolve();
function change(paseo: Paseo, workspaceId: string, edit: (run: Run) => void | Promise<void>) {
  const next = queue.then(async () => {
    const ref = paseo.workspaces.ref(workspaceId);
    const run = runSchema.parse((await ref.refresh())?.metadata?.[RUN_KEY]);
    await edit(run);
    await ref.setMetadata({ [RUN_KEY]: run });
  });
  queue = next.catch(() => undefined);
  return next;
}

const newStage = (name: string): Stage => ({ name, agents: [], waiting: [], done: false });

function prompt(stage: string, input: string, script: string[]) {
  return [
    PROMPT_START,
    `<!-- stage: ${stage} -->`,
    `<!-- input: ${input.replaceAll(/\s+/g, " ")} -->`,
    "",
    skillText(stage),
    "",
    "---",
    "",
    `## Input\n\n${input}`,
    "",
    "## Handing on\n\nAsk the human only with the `deliverer_ask` tool, one call per round, then end your turn. " +
      "When you are done, call `deliverer_report` once with the reference of what you made.",
    "",
    ...(isReal(input) ? [] : script.map((line) => `>>> ${line}`)),
  ].join("\n");
}

export function contributePrototypeRun(server: PluginServerContext) {
  async function startStage(paseo: Paseo, workspaceId: string, stage: string, input: string) {
    const agent = await paseo.workspaces.ref(workspaceId).agents.create({
      config: isReal(input) ? { provider: "claude/claude-haiku-5-5", modeId: "auto" } : { provider: "fake/default" },
      title: stage,
      background: true,
      labels: { "deliverer/ask": "true", "deliverer/run": "true" },
      prompt: prompt(stage, input, stageScript(stage)),
    });
    log("stage started", { stage, agent: agent.id });
    return { id: agent.id, name: stage };
  }

  const reportTool = defineAgentTool({
    name: "deliverer_report",
    description:
      "Report the result of your stage: the reference (URL or path) of what you made. Call it once, when done.",
    input: z.object({ result: z.string() }),
    async execute({ result }, { agent, paseo }) {
      const workspaceId = agent.workspaceId!;
      await change(paseo, workspaceId, async (run) => {
        const at = run.stages.findIndex(({ agents }) => agents.some(({ id }) => id === agent.id));
        const stage = run.stages[at];
        if (!stage || stage.done) return;
        stage.done = true;
        stage.agents.find(({ id }) => id === agent.id)!.result = result;
        const next = run.stages[at + 1];
        if (next) next.agents.push(await startStage(paseo, workspaceId, next.name, result));
      });
      return { text: "Reported. End your turn." };
    },
  });

  server.addHook("agent.open.before", async ({ request }) => {
    if (request.labels["deliverer/run"] !== "true") return;
    return { ...request, tools: [...request.tools, reportTool] };
  });

  server.handle(startRpc, async ({ workspaceId, route, work, again }, { paseo }) => {
    // Checking the settings and the skills takes a moment in the real plugin too.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    if (route === "complex" && !again) {
      return {
        refused: [
          {
            title: "Work the map: this model is no longer offered",
            detail: "The Map ticket row is set to “Sonnet 5.1”. Pick another model.",
            action: "settings" as const,
          },
          {
            title: "Chart: a skill is missing",
            detail: "“wayfinder” is not in /home/sam/skills.",
            action: "settings" as const,
          },
        ],
      };
    }
    const stages = STAGES[route].map(newStage);
    stages[0]!.agents.push(await startStage(paseo, workspaceId, stages[0]!.name, work));
    const run: Run = { route, work, stopped: false, stages };
    await paseo.workspaces.ref(workspaceId).setMetadata({ [RUN_KEY]: run });
    return { refused: [] };
  });

  // Creating the workspace of this name fills the throwaway Paseo with the made-up runs.
  server.addHook("workspace.create.after", async ({ workspace }, { paseo }) => {
    if (workspace.name !== "Newsletter sign-up") return;
    for (const demo of demoRuns) {
      const target = await paseo.workspaces.create({
        title: demo.title,
        source: { kind: "directory", path: workspace.cwd },
      });
      const create = async (
        { name, script, apart, children = [] }: DemoAgent,
        stage: string,
        input: string,
        parent?: string,
      ) => {
        const place = apart
          ? await paseo.workspaces.create({
              title: name,
              background: true,
              source: { kind: "directory", path: workspace.cwd },
            })
          : target;
        const agent = await place.agents.create({
          config: { provider: "fake/default" },
          title: name,
          background: demo.background ?? true,
          ...(parent ? { parent } : {}),
          labels: { "deliverer/ask": "true", "deliverer/run": "true" },
          prompt: demo.bare
            ? `${skillText(stage)}\n${script.map((line) => `>>> ${line}`).join("\n")}`
            : prompt(stage, input, script),
        });
        for (const child of children) await create(child, "child", `Ticket: ${child.name}`, agent.id);
        return agent.id;
      };
      const stages = STAGES[demo.route as Route].map(newStage);
      for (const [i, made] of demo.stages.entries()) {
        const stage = stages[i]!;
        stage.done = made.done ?? false;
        stage.waiting = made.waiting ?? [];
        for (const agent of made.agents) {
          const { type, result, error } = agent;
          const from = demo.stages[i - 1]?.agents[0]?.result ?? demo.work;
          const id = await create(agent, stage.name, type ? `${from}\n\nTicket: ${agent.name}` : from);
          stage.agents.push({
            id,
            name: agent.name,
            ...(type && { type }),
            ...(result && { result }),
            ...(error && { error }),
          });
        }
      }
      const run: Run = { route: demo.route, work: demo.work, stopped: demo.stopped ?? false, stages };
      await target.setMetadata({ [RUN_KEY]: run });
      log("made up", demo.title);
    }
    log("ready", {});
  });
}
