import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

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

// What an agent needs to play its steps.
export interface Turn {
  sessionId: string;
  cwd: string;
  folder: string | undefined;
  tools: Client;
  stop: AbortSignal;
  say(text: string): void | Promise<void>;
}

// Paseo joins messages that arrive while an agent is busy into one prompt, each with this marker at its end.
const MESSAGE_END = /(?<=\n<paseo-message [^>]*\/>)\n+/;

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

function findSteps(folder: string | undefined, prompt: string): Iterable<Step> {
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
class Results {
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

async function callTool({ tools, stop }: Turn, name: string, input: Record<string, unknown> = {}): Promise<unknown> {
  const { structuredContent, content } = await tools.callTool({ name, arguments: input }, undefined, { signal: stop });
  return structuredContent ?? content;
}

function runShell({ cwd, stop }: Turn, command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // Its own process group, so that a cancelled turn also ends what the command started.
    const child = spawn("sh", ["-c", command], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const kill = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // It has just ended by itself.
      }
    };
    let output = "";
    let errors = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (errors += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      stop.removeEventListener("abort", kill);
      if (code === 0) resolve(output.trim());
      else reject(new Error(`"${command}" ended with ${code}: ${errors.trim() || output.trim()}`));
    });
    stop.addEventListener("abort", kill);
  });
}

async function waitFor({ folder, stop }: Turn, name: string): Promise<void> {
  const file = path.join(folder ?? "", "go", name);
  while (!existsSync(file)) await sleep(100, undefined, { signal: stop });
}

// The steps that both fake agents play. Resolves to what the step can save.
export async function playStep(turn: Turn, step: Step): Promise<unknown> {
  if ("say" in step) return turn.say(step.say);
  if ("wait" in step) return waitFor(turn, step.wait);
  if ("tool" in step) return callTool(turn, step.tool, step.input);
  if ("shell" in step) return runShell(turn, step.shell);
  throw new Error(`Not a step of this agent: ${JSON.stringify(step)}`);
}

export async function playPrompt(turn: Turn, prompt: string, play: (step: Step) => Promise<unknown>): Promise<void> {
  const results = new Results(turn.folder, turn.sessionId);
  for (const message of prompt.split(MESSAGE_END)) {
    for (const step of findSteps(turn.folder, message)) {
      turn.stop.throwIfAborted();
      const result = await play(results.fillIn(step));
      if (result) await turn.say(typeof result === "string" ? result : JSON.stringify(result));
      if ("save" in step && step.save) results.save(step.save, result);
    }
  }
}
