import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { reasonOf } from "../../shared/reason-of.ts";
import type { Route, StageId } from "../../shared/stages.ts";
import { readCommitOfMain, runGh } from "../test-repo.ts";
import { type Facts, saveCosts, saveEvidence } from "./evidence.ts";
import { openNotes, say } from "./notes.ts";
import { openRunPage, type RunPage } from "./page.ts";
import { play } from "./play.ts";
import { waitForLongLogin } from "./renew-login.ts";
import { writeReport } from "./report.ts";
import { readEvidence } from "./saved-evidence.ts";
import { readSheet, ROWS, setUp } from "./set-up.ts";
import { agentsOf, isFinished } from "./stored-run.ts";
import { openThrowaway, type Throwaway, worktree } from "./throwaway.ts";
import { giveVerdict, type Verdict } from "./verdict.ts";

const STOP_TIMEOUT_MS = 60_000;

/** Plays a run until this stage has started, and deletes its throwaway. Returns whether its verdict fails nothing. */
export async function playRun(route: Route, until: StageId): Promise<boolean> {
  const sheet = readSheet(route);
  // For the throwaway, the branch and the folder of the run alike.
  const time = new Date().toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");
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
  const facts: Facts = { name, route, until, rows: ROWS };
  let page: RunPage | undefined;

  try {
    const workspaceId = await setUp(throwaway, name);
    facts.workspaceId = workspaceId;
    page = await openRunPage(throwaway.url(), { id: workspaceId, title: name }, notes, pictures);
    facts.mainBefore = readCommitOfMain(runGh);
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
  await end("Counting the costs", async () => saveCosts(throwaway, evidence));
  await end("Saving the evidence", () => saveEvidence(throwaway, evidence, facts));
  const verdicts: Verdict[] = [];
  await end("Giving the verdict", async () => verdicts.push(giveVerdict(readEvidence(evidence))));
  await end("Closing the browser", () => page?.close());
  const isDown = await end("Deleting the throwaway Paseo", () => throwaway.dev("down"));

  const [verdict] = verdicts;
  const isReported = await end("Writing the report", async () =>
    writeReport(folder, facts, { verdict, findings: failed }),
  );

  say(facts.endedEarly === undefined ? "The run reached its end" : `The run ended early. ${facts.endedEarly}`);
  for (const fault of failed) say(fault);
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
