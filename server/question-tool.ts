import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type AgentToolDefinition, defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { questionSchema } from "../shared/questions";
import { agentText } from "./agent-texts";
import { noLongerWaits } from "./dismiss";
import { findAgent, openRound, type RunStore, type StoredAgent, type StoredRound } from "./run-store";

export function createQuestionTool(runs: RunStore): AgentToolDefinition {
  return defineAgentTool({
    name: "deliverer_ask",
    description: agentText("tools/ask"),
    input: z.object({ questions: z.array(questionSchema) }),
    execute({ questions }, { agent }) {
      let isStopped = false;
      let dismissed: StoredAgent["dismissed"];
      runs.changeAgent(agent.id, (asking, { stopped = false }) => {
        isStopped = stopped;
        ({ dismissed } = asking);
        if (dismissed) return;
        const open = openRound(asking);
        // An update of the plugin can cut off a call that was already stored, and the agent then calls again.
        if (open && isDeepStrictEqual(open.questions, questions)) return;
        const replaced: StoredRound[] = [];
        // Also an earlier one that never reached the agent, which would be open again otherwise.
        for (let round = open; round; round = openRound(asking)) {
          replaced.push(round);
          asking.rounds.pop();
        }
        if (questions.length === 0) return;
        // What the human has already answered stays, where the agent asks it again.
        const answers = questions.map(
          (question) =>
            replaced.flatMap((round) =>
              round.answers.filter((_, index) => isDeepStrictEqual(round.questions[index], question)),
            )[0] ?? { picks: [], text: "" },
        );
        asking.rounds.push({ id: randomUUID(), questions, answers, sent: false });
      });
      if (dismissed) return { isError: true, text: `Not shown to the user: ${noLongerWaits(dismissed)}` };
      if (questions.length === 0) return { text: "No questions are open now." };
      if (isStopped) {
        return {
          text: "The user stopped this run and sees the questions once they continue it. End your turn. If you need an answer now, ask in your last message.",
        };
      }
      return {
        text: "The user sees the questions now. End your turn with one short sentence, without repeating them. If they write a message instead of answering, reply to it: the questions stay open. If that message settles some of them, call this tool again with only those still open, or with an empty list.",
      };
    },
  });
}

// A provider's own question tool would show its questions outside the question sheet.
export function declineOtherQuestionTools(server: PluginServerContext, runs: RunStore): void {
  server.addHook("agent.permission.before", async ({ agent, request }) => {
    const run = runs.findByAgent(agent.id);
    if (request.kind !== "question" || !run) return;
    const instead = findAgent(run, agent.id)
      ? "Ask with `deliverer_ask` instead."
      : "If your rules say that nobody answers questions, decide yourself and say so in your result. Otherwise end your turn with the question as your last message.";
    return { type: "deny", message: `Not shown to the user. ${instead}` };
  });
}
