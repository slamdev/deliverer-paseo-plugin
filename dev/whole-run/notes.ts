import { appendFileSync } from "node:fs";
import path from "node:path";
import type { CodeLook } from "./saved-evidence.ts";

/** What only the harness knows of a run. Written at once, into the evidence of the run. */
export interface Notes {
  // Everything that was pressed or typed in the page after it was set up.
  press(kind: "submit" | "open chat" | "answer" | "allow" | "stop", did: string): void;
  prompt(prompt: { agent: string; tool: string; description: string }): void;
  code(look: Omit<CodeLook, "at">): void;
}

export function openNotes(folder: string): Notes {
  const note = (file: string, what: object) =>
    appendFileSync(path.join(folder, file), `${JSON.stringify({ at: new Date().toISOString(), ...what })}\n`);
  return {
    press: (kind, did) => note("presses.jsonl", { kind, did }),
    prompt: (prompt) => note("permission-prompts.jsonl", prompt),
    code: (look) => note("code-looks.jsonl", look),
  };
}

export const say = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${text}`);
