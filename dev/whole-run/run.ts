import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { reasonOf } from "../../shared/reason-of.ts";
import { isFinished, type StageId } from "../../shared/stages.ts";
import { bundleAgentTexts } from "../bundle-agent-texts.ts";
import { bundleSkills } from "../bundle-skills.ts";
import { worktree } from "../state-folder.ts";
import { listBranches, readCommitOfMain, REPO, runGh } from "../test-repo.ts";
import { clearMade, findMade, leaveMade, type Made, type NotCleared } from "./clearing.ts";
import { type Facts, saveCosts, saveEvidence, saveMade } from "./evidence.ts";
import { findChange, noteWorktree, type WorktreeNote } from "./look-at-files.ts";
import { openNotes, say } from "./notes.ts";
import { openRunPage, type RunPage } from "./page.ts";
import { play } from "./play.ts";
import { keepGitHubLogin, waitForLongLogin } from "./renew-login.ts";
import { writeReport } from "./report.ts";
import { readEvidence, readForReport } from "./saved-evidence.ts";
import { cloneOf, openDraft, readSheet, ROWS, setUp } from "./set-up.ts";
import { agentsOf } from "./stored-run.ts";
import { openThrowaway, type Throwaway } from "./throwaway.ts";
import { giveVerdict, type Verdict } from "./verdict.ts";
import type { Work } from "./works.ts";

const STOP_TIMEOUT_MS = 60_000;

export interface RunOptions {
  // Missing if the run is to go to its end.
  until?: StageId;
  // Whether the run has the stage Review.
  review: boolean;
}

/**
 * Plays a run until this stage has started, or to its end, and deletes its throwaway. Returns its verdict, unless none
 * could be given.
 */
export async function playRun(work: Work, { until, review }: RunOptions): Promise<Verdict | undefined> {
  const sheet = readSheet(work);
  const startedAt = new Date().toISOString();
  // For the throwaway, the branch and the folder of the run alike.
  const time = startedAt.slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  const name = `${work}-${time}-${randomBytes(2).toString("hex")}`;
  say(`The run and its throwaway Paseo are called ${name}`);
  say(`If this command is killed, delete the throwaway: node dev/paseo.ts --instance ${name} down`);
  await waitForLongLogin();

  const throwaway = openThrowaway(name);
  const folder = path.join(worktree, "whole-runs", name);
  const evidence = path.join(folder, "evidence");
  mkdirSync(evidence, { recursive: true });
  const pictures = path.join(folder, "screenshots");
  mkdirSync(pictures);
  const notes = openNotes(evidence);
  const facts: Facts = { name, work, until, review, rows: ROWS, startedAt };
  const findings: string[] = [];
  let page: RunPage | undefined;
  // Also of a submit that failed, because its run can have started all the same.
  let submittedAt: string | undefined;

  const tell = (finding: string) => {
    findings.push(finding);
    say(finding);
  };

  // One that fails doesn't keep the next from being done.
  async function end(what: string, act: () => Promise<unknown> | undefined): Promise<boolean> {
    say(what);
    try {
      await act();
      return true;
    } catch (error) {
      findings.push(`${what} failed: ${reasonOf(error)}`);
      say(`${what} failed`);
      return false;
    }
  }

  let worktreeBefore: WorktreeNote | undefined;
  await end("Noting the state of the plugin's worktree", async () => {
    // The throwaway does this too when it starts, and it can bring the tried skills to another commit.
    bundleSkills();
    bundleAgentTexts();
    worktreeBefore = await noteWorktree(worktree);
  });

  const stopKeepingLogin = keepGitHubLogin();
  try {
    const { workspaceId, cwd } = await setUp(throwaway, name, review);
    facts.workspaceId = workspaceId;
    page = await openRunPage(throwaway.url(), { id: workspaceId, title: name }, notes, pictures);
    facts.mainBefore = readCommitOfMain(runGh);
    facts.branchesBefore = listBranches(runGh);
    openDraft(throwaway, name, cwd);
    say(`Submitting: ${sheet.command}`);
    submittedAt = new Date().toISOString();
    await page.submit(sheet.command);
    facts.submittedAt = submittedAt;
    await play({ throwaway, workspaceId, page, submittedAt, sheet, until, notes, tell });
  } catch (error) {
    facts.endedEarly = reasonOf(error);
    say(`The run ends early. ${facts.endedEarly}`);
  }

  facts.endedAt = new Date().toISOString();

  await end("Stopping the run", () => stopRun(throwaway, facts.workspaceId, page));
  await end("Taking the last screenshot", () => page?.takePicture("end"));
  const isSaved = await end("Saving the evidence", () => saveEvidence(throwaway, evidence, facts));
  await end("Closing the browser", () => page?.close());
  // Also after a finished or stopped run, where a child agent can still be at work.
  const isStopped = await end("Stopping the throwaway's Paseo", () => throwaway.cli("daemon", "stop"));
  stopKeepingLogin();
  await end("Looking for changes in the plugin's worktree", async () => {
    // Then it is a finding already that the state before the run is not known.
    if (worktreeBefore === undefined) return;
    const change = await findChange(worktree, worktreeBefore);
    if (change !== undefined) findings.push(`The plugin's worktree changed during the run: ${change}`);
  });
  await end("Counting the costs", async () => saveCosts(throwaway, evidence));
  const found: Made[] = [];
  const isNoted = await end("Noting what the run made on GitHub", async () => {
    const { workspaceId, branchesBefore } = facts;
    // Then nothing was made there yet.
    if (workspaceId === undefined || !branchesBefore) return;
    // Without a run there can still be the draft PR and its two branches.
    const run = throwaway.readRun(workspaceId) ?? { agents: [] };
    const since = submittedAt ?? startedAt;
    const { chats } = readForReport(evidence);
    const all = findMade(runGh, { run, chats, clone: cloneOf(throwaway), name, submittedAt: since, branchesBefore });
    found.push(all.made);
    saveMade(evidence, all);
  });
  const verdicts: Verdict[] = [];
  await end("Giving the verdict", async () => {
    const given = giveVerdict(readEvidence(evidence));
    verdicts.push(given);
    findings.push(...given.findings);
  });
  const [made] = found;
  const notCleared = made ? clear(made, { isStopped, isSaved: isSaved && isNoted }) : isNoted ? [] : undefined;
  const isDown = await end("Deleting the throwaway Paseo", () => throwaway.dev("down"));

  const [verdict] = verdicts;
  const isReported = await end("Writing the report", async () =>
    writeReport(folder, facts, { verdict, findings, notCleared }),
  );

  say(facts.endedEarly === undefined ? "The run reached its end" : `The run ended early. ${facts.endedEarly}`);
  for (const finding of findings) say(finding);
  for (const { address, why } of notCleared ?? []) say(`Stays on GitHub: ${address}. ${why}`);
  if (!isDown) say(`YOUR LOGINS ARE STILL LENT. Run: node dev/paseo.ts --instance ${name} down`);
  say(isReported ? `Report: ${path.join(folder, "report.md")}` : `Evidence: ${evidence}`);
  if (!verdict) return undefined;
  for (const { number, claim, outcome, shown } of verdict.points) {
    say(`${number} ${outcome}: ${claim}`);
    for (const what of shown) say(`    ${what}`);
  }
  say(verdict.lastLine);
  return verdict;
}

async function stopRun(throwaway: Throwaway, workspaceId: string | undefined, page: RunPage | undefined) {
  const read = () => (workspaceId === undefined ? undefined : throwaway.readRun(workspaceId));
  const run = read();
  if (!run || !page || isFinished(run)) return;
  await page.stopRun();
  const givesUp = Date.now() + STOP_TIMEOUT_MS;
  for (;;) {
    const now = read();
    const working = now ? agentsOf(now).filter(({ inTurn }) => inTurn) : [];
    if (now?.stopped && working.length === 0) return;
    if (Date.now() > givesUp) throw new Error(`Still at work: ${working.map(({ name }) => name).join(", ")}`);
    await sleep(500);
  }
}

/** Removes what the run made on GitHub, and returns what stays there. */
function clear(made: Made, { isStopped, isSaved }: { isStopped: boolean; isSaved: boolean }): NotCleared[] {
  if (!isStopped) return leaveMade(made, "An agent of the run may still be at work");
  if (!isSaved) return leaveMade(made, "The evidence could not be saved");
  say(`Clearing ${REPO}`);
  const { cleared, left } = clearMade(runGh, made);
  for (const address of cleared) say(`  Cleared ${address}`);
  return left;
}
