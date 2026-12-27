import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CodeLook, PrReading, Restart } from "./saved-evidence.ts";
import type { Question } from "../../shared/questions.ts";
import type { CallCost, HumanAnswer } from "../made-up-human.ts";

/** A question round, and how the made-up human answered it. */
export interface AskedRound {
  // The name of the agent that asked, and the round's id in the stored run.
  agent: string;
  id: string;
  questions: Question[];
  // Missing if the made-up human gave no valid answer.
  answers?: HumanAnswer[];
  // The calls to Claude for the answers, and how long they took together.
  calls: CallCost[];
  milliseconds: number;
}

/** What only the harness knows of a run. Written at once, into the evidence of the run. */
export interface Notes {
  // Everything that was pressed or typed in the page after it was set up.
  press(kind: "submit" | "open chat" | "answer" | "allow" | "stop", did: string): void;
  prompt(prompt: { agent: string; tool: string; description: string }): void;
  code(look: Omit<CodeLook, "at">): void;
  round(round: AskedRound): void;
  // The one restart of the run.
  restart(restart: Restart): void;
  prReading(reading: Omit<PrReading, "at">): void;
}

export function openNotes(folder: string): Notes {
  const note = (file: string, what: object) =>
    appendFileSync(path.join(folder, file), `${JSON.stringify({ at: new Date().toISOString(), ...what })}\n`);
  return {
    press: (kind, did) => note("presses.jsonl", { kind, did }),
    prompt: (prompt) => note("permission-prompts.jsonl", prompt),
    code: (look) => note("code-looks.jsonl", look),
    round: (round) => note("rounds.jsonl", round),
    restart: (restart) => writeFileSync(path.join(folder, "restart.json"), `${JSON.stringify(restart, null, 2)}\n`),
    prReading: (reading) => note("pr-readings.jsonl", reading),
  };
}

export const say = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${text}`);
