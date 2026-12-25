// Throwaway probe for the ways a question can travel from an agent to the human and back.
import { randomUUID } from "node:crypto";
import path from "node:path";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { runAcpProvider } from "@getpaseo/plugin/server/acp";
import { z } from "zod";
import { answerRpc, ASK_KEY, askSchema, questionSchema, type Ask } from "../shared/ask";

const log = (event: string, data: unknown) =>
  console.log(`[ask] ${new Date().toISOString()} ${event}`, JSON.stringify(data));

export function contributeAsk(server: PluginServerContext) {
  const waiting = new Map<string, (answers: string[]) => void>();

  const row = (ask: Ask) => ({ type: "plugin" as const, id: ask.id, kind: "ask", version: 1, data: ask });

  const askTool = defineAgentTool({
    name: "deliverer_ask",
    description: "Ask the human one round of questions.",
    input: z.object({
      questions: z.array(questionSchema).min(1),
      delivery: z.enum(["wait", "end"]).default("end"),
      surface: z.enum(["row", "footer", "panel"]).default("footer"),
      notify: z.boolean().default(true),
    }),
    async execute({ questions, delivery, surface, notify }, { agent, paseo, notifications, signal }) {
      const ask: Ask = { id: randomUUID(), status: "open", delivery, surface, questions };
      const ref = paseo.agents.ref(agent.id);
      await ref.setMetadata({ [ASK_KEY]: ask });
      await ref.timeline.append(row(ask));
      if (notify) {
        const sent = await notifications.send({
          title: `${agent.title ?? "An agent"} has ${questions.length} questions`,
          body: questions[0]!.question,
          key: `ask:${ask.id}`,
          open: { type: "agent", agentId: agent.id },
        });
        log("notification", sent);
      }
      log("asked", { agent: agent.id, parent: agent.parentAgentId, delivery });
      if (delivery === "end") {
        return { text: "The questions are with the human. End your turn now. The answers arrive as your next prompt." };
      }
      const started = Date.now();
      return new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => {
          waiting.delete(ask.id);
          log("wait aborted", {
            afterSeconds: Math.round((Date.now() - started) / 1000),
            reason: String(signal.reason),
          });
          reject(new Error("aborted"));
        });
        waiting.set(ask.id, (answers) => {
          log("wait answered", { afterSeconds: Math.round((Date.now() - started) / 1000) });
          resolve({ text: format(questions, answers) });
        });
      });
    },
  });

  server.addHook("agent.open.before", async ({ request }) => {
    log("open", { agent: request.agentId, reason: request.reason, purpose: request.purpose, labels: request.labels });
    if (request.labels["deliverer/ask"] !== "true" && !request.labels["paseo.parent-agent-id"]) return;
    return { ...request, tools: [...request.tools, askTool] };
  });

  server.handle(answerRpc, async ({ agentId, id, answers }, { paseo }) => {
    const ref = paseo.agents.ref(agentId);
    await ref.refresh();
    const ask = askSchema.parse(ref.metadata?.[ASK_KEY]);
    if (ask.id !== id || ask.status !== "open") throw new Error("Already answered");
    const answered: Ask = { ...ask, status: "answered", answers };
    await ref.setMetadata({ [ASK_KEY]: answered });
    await ref.timeline.append(row(answered));
    const resolve = waiting.get(id);
    waiting.delete(id);
    if (resolve) {
      resolve(answers);
      return { via: "tool-result" as const };
    }
    await ref.send(format(ask.questions, answers));
    return { via: "prompt" as const };
  });

  // Paseo turns an ACP form request into a question only for a provider that a plugin registers. The plugin runs in
  // the state folder of dev/paseo.ts.
  server.registerProvider(
    runAcpProvider({
      id: "asker",
      label: "Asker",
      command: [process.execPath, path.resolve("../../dev/fake-agent.ts")],
    }),
  );

  // What plugin code sees of a provider's own question, and whether it can answer it.
  server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
    log("permission.before", { agent: agent.id, title: agent.title, request });
    if (request.kind === "question" && agent.title?.includes("plugin declines")) {
      await paseo.agents.ref(agent.id).respondToPermission({
        requestId: request.id,
        response: { behavior: "deny", message: "Ask with deliverer_ask instead." },
      });
      return;
    }
    if (request.kind !== "question" || !agent.title?.includes("plugin answers")) return;
    const questions = (request.input?.questions ?? []) as { header: string; options: { label: string }[] }[];
    const answers = Object.fromEntries(questions.map(({ header, options }) => [header, options[0]?.label ?? "ok"]));
    await paseo.agents
      .ref(agent.id)
      .respondToPermission({ requestId: request.id, response: { behavior: "allow", updatedInput: { answers } } });
  });
  server.addHook("agent.permission.after", async ({ agent, requestId, resolution }) => {
    log("permission.after", { agent: agent.id, requestId, resolution });
  });
  server.addHook("agent.turn.after", async ({ agent, outcome }) => log("turn.after", { agent: agent.id, outcome }));
}

function format(questions: Ask["questions"], answers: string[]): string {
  return questions.map(({ question }, i) => `tell ${i + 1}. ${question} -> ${answers[i] || "(no answer)"}`).join("\n");
}
