import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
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
    lastWrittenAt() {
      if (!existsSync(transcripts)) return undefined;
      const files = readdirSync(transcripts, { recursive: true, encoding: "utf8" }).filter((file) =>
        file.endsWith(".jsonl"),
      );
      const times = files.map(
        (file) => statSync(path.join(transcripts, file), { throwIfNoEntry: false })?.mtimeMs ?? 0,
      );
      return times.length > 0 ? Math.max(...times) : undefined;
    },
  };
}
