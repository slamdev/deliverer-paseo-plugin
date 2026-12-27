import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { countCost, type SessionCost } from "./cost.ts";
import { parseStoredRun, type StoredRun } from "./stored-run.ts";

const run = promisify(execFile);

export const worktree = path.resolve(import.meta.dirname, "../..");

/** The throwaway Paseo of one run. */
export interface Throwaway {
  // Where all its files are, until `down`.
  folder: string;
  // Runs a command of dev/paseo.ts, and returns what it printed.
  dev(...command: string[]): Promise<string>;
  // Runs a command of Paseo, and returns its answer.
  cli<Answer>(...command: string[]): Promise<Answer>;
  url(): string;
  // The file that holds the run of this workspace.
  runFile(workspaceId: string): string;
  // `undefined` before the run has started.
  readRun(workspaceId: string): StoredRun | undefined;
  // What the agents have cost so far, by session of Claude.
  readCosts(): SessionCost[];
  // The sessions of Claude, each with the id of the agent that it belongs to.
  readSessions(): { session: string; agentId: string }[];
  // When an agent's Claude last wrote to its transcript, in milliseconds.
  lastWrittenAt(): number | undefined;
}

export function openThrowaway(name: string): Throwaway {
  const folder = path.join(worktree, ".paseo-dev", name);
  const transcripts = path.join(folder, "home/.claude/projects");

  async function dev(...command: string[]): Promise<string> {
    const args = [path.join(worktree, "dev/paseo.ts"), "--instance", name, ...command];
    try {
      const { stdout } = await run(process.execPath, args, { timeout: 180_000, maxBuffer: 1024 ** 3 });
      return stdout;
    } catch (error) {
      const { stdout = "", stderr = "", killed } = error as { stdout?: string; stderr?: string; killed?: boolean };
      const why = killed ? "it took too long" : stderr.trim() || stdout.trim() || "no output";
      throw new Error(`\`dev/paseo.ts ${command.join(" ")}\` failed: ${why}`, { cause: error });
    }
  }

  const runFile = (workspaceId: string) =>
    path.join(folder, "paseo/plugin-data/deliverer/runs", `${encodeURIComponent(workspaceId)}.json`);

  const transcriptFiles = () =>
    existsSync(transcripts)
      ? readdirSync(transcripts, { recursive: true, encoding: "utf8" })
          .filter((file) => file.endsWith(".jsonl"))
          .map((file) => path.join(transcripts, file))
      : [];

  return {
    folder,
    dev,
    cli: async <Answer>(...command: string[]) => JSON.parse(await dev("cli", ...command, "--json")) as Answer,
    url: () => (JSON.parse(readFileSync(path.join(folder, "instance.json"), "utf8")) as { url: string }).url,
    runFile,
    readRun(workspaceId) {
      const file = runFile(workspaceId);
      return existsSync(file) ? parseStoredRun(readFileSync(file, "utf8")) : undefined;
    },
    readCosts: () => countCost(transcriptFiles().flatMap((file) => readFileSync(file, "utf8").split("\n"))),
    readSessions() {
      const database = new DatabaseSync(path.join(folder, "paseo/paseo.db"), { readOnly: true });
      try {
        // No command of Paseo tells this.
        const rows = database.prepare("SELECT session_id, agent_id FROM agent_provider_sessions").all();
        return rows.map((row) => ({ session: String(row.session_id), agentId: String(row.agent_id) }));
      } finally {
        database.close();
      }
    },
    lastWrittenAt() {
      const times = transcriptFiles().map((file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0);
      return times.length > 0 ? Math.max(...times) : undefined;
    },
  };
}
