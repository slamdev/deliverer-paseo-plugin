import { reasonOf } from "../../shared/reason-of.ts";
import { STAGE_NAMES } from "../../shared/stages.ts";
import { readPr, runGh } from "../test-repo.ts";
import { type Notes, say } from "./notes.ts";
import type { RunPage } from "./page.ts";
import type { PullRequest } from "./saved-evidence.ts";
import { endedStages, findPr, type StoredRun } from "./stored-run.ts";

const LOOK_MS = 3_000;

/** Returns what looks at GitHub's check and at the Run tab, side by side, once the PR agent has started. */
export function followCheck(page: RunPage, notes: Notes): (run: StoredRun) => Promise<void> {
  let lookedAt = 0;
  return async (run) => {
    const pr = findPr(run);
    if (pr === undefined || !run.agents.some(({ stage }) => stage === "pr")) return;
    if (Date.now() - lookedAt < LOOK_MS) return;
    lookedAt = Date.now();
    try {
      // Before GitHub, because a check that ends between the two looks would seem unfinished beside a PR agent that has
      // seen its end.
      const start = `${STAGE_NAMES.pr}, `;
      const shown = (await page.readOutline()).find((label) => label.startsWith(start));
      // The page shows the agent a moment later than the stored run has it, or doesn't follow the run.
      if (shown === undefined) return;
      const { statusCheckRollup } = readPr<Pick<PullRequest, "statusCheckRollup">>(runGh, pr, ["statusCheckRollup"]);
      const checks = statusCheckRollup.map(({ name, status }) => ({ name, status }));
      notes.prReading({ ended: endedStages(run), checks, shownAs: shown.slice(start.length) });
    } catch (error) {
      say(`Could not look at the check of the PR: ${reasonOf(error)}`);
    }
  };
}
