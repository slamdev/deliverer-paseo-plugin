import { setTimeout as sleep } from "node:timers/promises";
import { reasonOf } from "../../shared/reason-of.ts";
import { readIssue, runGh } from "../test-repo.ts";
import { type Notes, say } from "./notes.ts";
import type { PublishedSpec } from "./saved-evidence.ts";
import { findSpecReport, type StoredRun } from "./stored-run.ts";

const MOST_TRIES = 3;
const PAUSE_MS = 5_000;

/**
 * Returns what looks up the spec on GitHub once Spec has reported it. Fails if that can't be read, because a run that
 * ends with the next stage has no later chance, and must not pass without it.
 */
export function followSpec(notes: Notes): (run: StoredRun) => Promise<void> {
  let isKnown = false;
  return async (run) => {
    const spec = findSpecReport(run)?.spec;
    if (isKnown || spec === undefined) return;
    for (let tries = 1; !isKnown; tries += 1) {
      try {
        const { title } = readIssue<Pick<PublishedSpec, "title">>(runGh, spec, ["title"]);
        notes.publishedSpec({ url: spec, title });
        isKnown = true;
      } catch (error) {
        if (tries === MOST_TRIES) throw new Error(`The title of the spec ${spec} could not be read`, { cause: error });
        say(`Could not look at the spec: ${reasonOf(error)}`);
        await sleep(PAUSE_MS);
      }
    }
  };
}
