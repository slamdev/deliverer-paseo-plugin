import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reasonOf } from "../../shared/reason-of.ts";
import type { StageId } from "../../shared/stages.ts";
import { listReleasesOf, readCommitOf, readCommitOfMain, readPr, runGh } from "../test-repo.ts";
import type { findMade } from "./clearing.ts";
import { costOf } from "./cost.ts";
import { lookAtWorktrees } from "./look-at-files.ts";
import type { AgentCost, PullRequest, Release } from "./saved-evidence.ts";
import { cloneOf, type Rows } from "./set-up.ts";
import { findPr } from "./stored-run.ts";
import type { Throwaway } from "./throwaway.ts";
import type { Work } from "./works.ts";

/** What the harness itself knows of a run, besides its notes. A field is missing if the run didn't get that far. */
export interface Facts {
  name: string;
  work: Work;
  // Missing if the run was to go to its end.
  until?: StageId;
  // Whether Claude's two reviewers were on.
  review: boolean;
  // The settings that the run's agents start with.
  rows: Rows;
  startedAt: string;
  workspaceId?: string;
  // The commit of `main` in the test repository.
  mainBefore?: string;
  mainAfter?: string;
  // The branches in the test repository, which other runs use too.
  branchesBefore?: string[];
  // When the work was submitted, if the start was not refused.
  submittedAt?: string;
  endedAt?: string;
  // Why the run ended early, if it did.
  endedEarly?: string;
}

const writeJson = (folder: string, name: string, content: unknown) =>
  writeFileSync(path.join(folder, name), `${JSON.stringify(content, null, 2)}\n`);

/** Saves what Claude's transcripts say of the costs. They are deleted with the throwaway. Fails if a price is not known. */
export function saveCosts(throwaway: Throwaway, folder: string): void {
  const costs = throwaway.readCosts();
  // Without a session there may be no database yet either.
  const agents = new Map(costs.length > 0 ? throwaway.readSessions().map((one) => [one.session, one.agentId]) : []);
  const content: AgentCost[] = costs.map((cost) => ({ ...cost, agentId: agents.get(cost.session) }));
  writeJson(folder, "costs.json", content);
  // Only now, because the verdict needs the models of all sessions.
  costOf(costs);
}

/** Saves what the throwaway's end would delete. Tries everything, and then fails with all that could not be saved. */
export async function saveEvidence(throwaway: Throwaway, folder: string, facts: Facts): Promise<void> {
  const faults: string[] = [];
  async function save(what: string, act: () => unknown): Promise<void> {
    try {
      await act();
    } catch (error) {
      faults.push(`${what}: ${reasonOf(error)}`);
    }
  }
  const write = (name: string, content: unknown) => writeJson(folder, name, content);

  await save("commit of main", () => (facts.mainAfter = readCommitOfMain(runGh)));
  await save("facts", () => write("facts.json", facts));

  const runFile = facts.workspaceId === undefined ? undefined : throwaway.runFile(facts.workspaceId);
  // A start that was refused has left none.
  if (runFile !== undefined && (facts.submittedAt !== undefined || existsSync(runFile))) {
    await save("stored run", () => copyFileSync(runFile, path.join(folder, "stored-run.json")));
  }

  await save("pull request", () => {
    const run = facts.workspaceId === undefined ? undefined : throwaway.readRun(facts.workspaceId);
    const pr = run && findPr(run);
    if (pr === undefined) return;
    write(
      "pull-request.json",
      readPr<PullRequest>(runGh, pr, [
        "url",
        "headRefName",
        "baseRefName",
        "state",
        "isDraft",
        "statusCheckRollup",
        "body",
        "mergedAt",
        "mergeCommit",
      ]),
    );
  });

  await save("releases", () => {
    const releases: Release[] = listReleasesOf(runGh, facts.name).map((tag) => ({
      tag,
      commit: readCommitOf(runGh, tag),
    }));
    write("releases.json", releases);
  });

  const chats = path.join(folder, "chats");
  await save("agents", async () => {
    const agents = await throwaway.cli<{ id: string; name: string }[]>("ls", "--global", "--all");
    write("agents.json", agents);
    mkdirSync(chats, { recursive: true });
    for (const { id, name } of agents) {
      await save(`chat of ${name}`, async () => write(`chats/${id}.json`, await throwaway.cli("logs", id)));
    }
    await save("details of the agents", async () => {
      const details = [];
      for (const { id } of agents) details.push(await throwaway.cli("inspect", id));
      write("agent-details.json", details);
    });
  });
  await save("workspaces and worktrees", async () => {
    // Then there may be no clone either.
    if (facts.workspaceId === undefined) return;
    // The workspaces of child agents are in the background, and only listed with this switch.
    const workspaces = await throwaway.cli("workspace", "ls", "--background");
    write("leftovers.json", { workspaces, worktrees: await lookAtWorktrees(cloneOf(throwaway)) });
  });

  for (const log of ["keeper.log", "paseo/daemon.log"]) {
    await save(log, () => copyFileSync(path.join(throwaway.folder, log), path.join(folder, path.basename(log))));
  }
  await save("plugin.log", async () => writeFileSync(path.join(folder, "plugin.log"), await throwaway.dev("logs")));

  if (faults.length > 0) throw new Error(faults.join("\n"));
}

/** Saves what the run made on GitHub, with the texts of its issues. Fails if some of it could not be read. */
export function saveMade(folder: string, { made, issueTexts, faults }: ReturnType<typeof findMade>): void {
  writeJson(folder, "made.json", made);
  writeJson(folder, "issues.json", issueTexts);
  if (faults.length > 0) throw new Error(faults.join("\n"));
}
