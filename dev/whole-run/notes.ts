import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AllowedPrompt, AskedRound, CodeLook, PrReading, PublishedSpec, Restart } from "./saved-evidence.ts";

/** What only the harness knows of a run. Written at once, into the evidence of the run. */
export interface Notes {
  // Everything that was pressed or typed in the page after it was set up.
  press(kind: "submit" | "open chat" | "answer" | "allow" | "stop", did: string, round?: string): void;
  prompt(prompt: AllowedPrompt): void;
  code(look: Omit<CodeLook, "at">): void;
  round(round: Omit<AskedRound, "at">): void;
  // The one restart of the run.
  restart(restart: Restart): void;
  prReading(reading: Omit<PrReading, "at">): void;
  publishedSpec(spec: PublishedSpec): void;
}

export function openNotes(folder: string): Notes {
  const note = (file: string, what: object) =>
    appendFileSync(path.join(folder, file), `${JSON.stringify({ at: new Date().toISOString(), ...what })}\n`);
  const write = (file: string, what: object) =>
    writeFileSync(path.join(folder, file), `${JSON.stringify(what, null, 2)}\n`);
  return {
    press: (kind, did, round) => note("presses.jsonl", { kind, did, round }),
    prompt: (prompt) => note("permission-prompts.jsonl", prompt),
    code: (look) => note("code-looks.jsonl", look),
    round: (round) => note("rounds.jsonl", round),
    restart: (restart) => write("restart.json", restart),
    prReading: (reading) => note("pr-readings.jsonl", reading),
    publishedSpec: (spec) => write("published-spec.json", spec),
  };
}

export const say = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${text}`);
