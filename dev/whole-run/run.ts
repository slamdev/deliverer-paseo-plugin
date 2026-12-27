import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { reasonOf } from "../../shared/reason-of.ts";
import type { Route, StageId } from "../../shared/stages.ts";
import { listBranches, readCommitOfMain, REPO, runGh } from "../test-repo.ts";
import { clearMade, findMade, leaveMade, type Made, type NotCleared } from "./clearing.ts";
import { type Facts, saveCosts, saveEvidence, saveMade } from "./evidence.ts";
import { openNotes, say } from "./notes.ts";
import { openRunPage, type RunPage } from "./page.ts";
import { play } from "./play.ts";
import { waitForLongLogin } from "./renew-login.ts";
import { writeReport } from "./report.ts";
import { readEvidence } from "./saved-evidence.ts";
import { cloneOf, readSheet, ROWS, setUp } from "./set-up.ts";
import { agentsOf, isFinished } from "./stored-run.ts";
import { openThrowaway, type Throwaway, worktree } from "./throwaway.ts";
import { giveVerdict, type Verdict } from "./verdict.ts";

const STOP_TIMEOUT_MS = 60_000;

type End = (what: string, act: () => Promise<unknown> | undefined) => Promise<boolean>;

/** Plays a run until this stage has started, and deletes its throwaway. Returns whether its verdict fails nothing. */
export async function playRun(route: Route, until: StageId): Promise<boolean> {
  const sheet = readSheet(route);
  const startedAt = new Date().toISOString();
  // For the throwaway, the branch and the folder of the run alike.
  const time = startedAt.slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
  const name = `${route}-${time}-${randomBytes(2).toString("hex")}`;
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
  const facts: Facts = { name, route, until, rows: ROWS, startedAt };
  let page: RunPage | undefined;

  try {
    const workspaceId = await setUp(throwaway, name);
    facts.workspaceId = workspaceId;
    page = await openRunPage(throwaway.url(), { id: workspaceId, title: name }, notes, pictures);
    facts.mainBefore = readCommitOfMain(runGh);
    facts.branchesBefore = listBranches(runGh);
    say(`Submitting: ${sheet.command}`);
    const submittedAt = new Date().toISOString();
    await page.submit(sheet.command);
    facts.submittedAt = submittedAt;
    await play({ throwaway, workspaceId, page, submittedAt, sheet, until, notes });
  } catch (error) {
    facts.endedEarly = reasonOf(error);
    say(`The run ends early. ${facts.endedEarly}`);
  }

  facts.endedAt = new Date().toISOString();

  const failed: string[] = [];
  // One that fails doesn't keep the next from being done.
  async function end(what: string, act: () => Promise<unknown> | undefined): Promise<boolean> {
    say(what);
    try {
      await act();
      return true;
    } catch (error) {
      failed.push(`${what} failed: ${reasonOf(error)}`);
      say(`${what} failed`);
      return false;
    }
  }
  await end("Stopping the run", () => stopRun(throwaway, facts.workspaceId, page));
  await end("Taking the last screenshot", () => page?.takePicture("end"));
  const isSaved = await end("Saving the evidence", () => saveEvidence(throwaway, evidence, facts));
  await end("Closing the browser", () => page?.close());
  const notCleared = await clear({ throwaway, evidence, facts, isSaved, end });
  // Only now, because until Paseo is stopped a child agent can still be at work.
  await end("Counting the costs", async () => saveCosts(throwaway, evidence));
  // After the clearing, because it needs the costs. It reads only what is saved, so the clearing takes nothing from it.
  const verdicts: Verdict[] = [];
  await end("Giving the verdict", async () => verdicts.push(giveVerdict(readEvidence(evidence))));
  const isDown = await end("Deleting the throwaway Paseo", () => throwaway.dev("down"));

  const [verdict] = verdicts;
  const isReported = await end("Writing the report", async () =>
    writeReport(folder, facts, { verdict, findings: failed, notCleared }),
  );

  say(facts.endedEarly === undefined ? "The run reached its end" : `The run ended early. ${facts.endedEarly}`);
  for (const fault of failed) say(fault);
  for (const { address, why } of notCleared ?? []) say(`Stays on GitHub: ${address}. ${why}`);
  if (!isDown) say(`YOUR LOGINS ARE STILL LENT. Run: node dev/paseo.ts --instance ${name} down`);
  say(isReported ? `Report: ${path.join(folder, "report.md")}` : `Evidence: ${evidence}`);
  if (!verdict) return false;
  for (const { number, claim, outcome, shown } of verdict.points) {
    say(`${number} ${outcome}: ${claim}`);
    for (const what of shown) say(`    ${what}`);
  }
  say(verdict.lastLine);
  return verdict.exitCode === 0;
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

interface Clearing {
  throwaway: Throwaway;
  // The folder of the evidence, and whether all of it could be saved.
  evidence: string;
  isSaved: boolean;
  facts: Facts;
  end: End;
}

/** Removes what the run made on GitHub, and returns what stays there, or `undefined` if that is not known. */
async function clear({ throwaway, evidence, isSaved, facts, end }: Clearing): Promise<NotCleared[] | undefined> {
  // Also after a finished or stopped run, where a child agent can still be at work.
  const isStopped = await end("Stopping the throwaway's Paseo", () => throwaway.cli("daemon", "stop"));

  let made: Made | undefined;
  const isNoted = await end("Noting what the run made on GitHub", async () => {
    const { name, startedAt, workspaceId, branchesBefore } = facts;
    const run = workspaceId === undefined ? undefined : throwaway.readRun(workspaceId);
    // Then no agent has started.
    if (!run || !branchesBefore) return;
    const found = findMade(runGh, { run, clone: cloneOf(throwaway), name, startedAt, branchesBefore });
    made = found.made;
    saveMade(evidence, found);
  });

  if (!made) return isNoted ? [] : undefined;
  if (!isStopped) return leaveMade(made, "An agent of the run may still be at work");
  if (!isSaved || !isNoted) return leaveMade(made, "The evidence could not be saved");
  say(`Clearing ${REPO}`);
  const { cleared, left } = clearMade(runGh, made);
  for (const address of cleared) say(`  Cleared ${address}`);
  return left;
}
