import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

export type Script = Entry[];

interface Entry {
  prompt: string;
  steps: Step[];
}

export type Step =
  | { tools: true }
  | { tool: string; input?: Record<string, unknown>; save?: string }
  | { shell: string; save?: string }
  | { permission: string; save?: string }
  | { say: string }
  | { wait: string }
  | { fail: string };

const run = promisify(execFile);

// Inside the project's Git folder, the script leaves the worktree clean and reaches every worktree of the project.
export async function findScriptFolder(cwd: string): Promise<string | undefined> {
  try {
    const { stdout } = await run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd });
    return path.join(stdout.trim(), "fake-agent");
  } catch {
    return undefined;
  }
}

export function findSteps(folder: string | undefined, prompt: string): Iterable<Step> {
  const file = folder && path.join(folder, "script.json");
  const script = file && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Script) : [];
  return script.find((entry) => prompt.includes(entry.prompt))?.steps ?? takeLiterally(prompt);
}

function* takeLiterally(prompt: string): Iterable<Step> {
  const lines = prompt.split("\n").map((line) => line.trim());
  for (const line of lines.filter(Boolean)) {
    if (line === "tools") {
      yield { tools: true };
      continue;
    }
    const [, tool, input] = /^(\w+) (\{.*\})$/.exec(line) ?? [];
    if (!tool || !input) throw new Error(`Neither "tools" nor "<tool> <JSON input>": ${line}`);
    yield { tool, input: JSON.parse(input) as Record<string, unknown> };
  }
}

// What an agent's earlier steps saved. It is on disk because Paseo can end the agent's process between two turns.
export class Results {
  readonly #file: string | undefined;
  readonly #results: Record<string, unknown>;

  constructor(folder: string | undefined, sessionId: string) {
    this.#file = folder && path.join(folder, "results", `${sessionId}.json`);
    this.#results =
      this.#file && existsSync(this.#file)
        ? (JSON.parse(readFileSync(this.#file, "utf8")) as Record<string, unknown>)
        : {};
  }

  save(name: string, result: unknown): void {
    this.#results[name] = result;
    if (!this.#file) return;
    mkdirSync(path.dirname(this.#file), { recursive: true });
    writeFileSync(this.#file, JSON.stringify(this.#results));
  }

  fillIn(step: Step): Step {
    return JSON.parse(JSON.stringify(step), (_key, value: unknown) =>
      typeof value === "string"
        ? value.replace(/\{\{([\w.]+)\}\}/g, (_match, name: string) => this.#look(name))
        : value,
    ) as Step;
  }

  #look(name: string): string {
    const [saved = "", ...fields] = name.split(".");
    let value = this.#results[saved];
    for (const field of fields) value = (value as Record<string, unknown> | null | undefined)?.[field];
    if (value === undefined) {
      throw new Error(`Nothing to fill in for {{${name}}}. "${saved}" is ${JSON.stringify(this.#results[saved])}`);
    }
    return typeof value === "string" ? value : JSON.stringify(value);
  }
}
