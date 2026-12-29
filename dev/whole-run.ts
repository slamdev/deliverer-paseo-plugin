// The whole-run harness: plays a run with a real Claude in a throwaway Paseo, from `/deliver` on.
import { parseArgs } from "node:util";
import { reasonOf } from "../shared/reason-of.ts";
import { STAGE_IDS } from "../shared/stages.ts";
import { playRun, type RunOptions } from "./whole-run/run.ts";
import { endWithStarter, handOn, playSideBySide } from "./whole-run/side-by-side.ts";
import { type Work, WORKS } from "./whole-run/works.ts";

const ALL_WORKS = Object.keys(WORKS) as Work[];

// The stages at which a run can end.
const ENDS = STAGE_IDS.slice(1);

const USAGE = `node dev/whole-run.ts [rooms|calendar] [--review] [--until <stage>]

rooms, calendar  the work, with its answers in docs/tech/whole-run-sheet.md; both side by side if left out
--review         play the stage Review too, which a run skips otherwise
--until <stage>  end the run once this stage has started, or the next one if the run skips it:
                 ${ENDS.join(", ")}

It costs money, and lends your Claude and GitHub logins to the throwaway Paseo of each run until it is deleted.`;

// Throws for everything that it can't do.
function readCommand(args: string[]): RunOptions & { works: Work[] } {
  const options = { until: { type: "string" }, review: { type: "boolean", default: false } } as const;
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options });
  const [name, ...rest] = positionals;
  if (rest.length > 0) throw new Error(`Only one work can be named, not "${positionals.join(" ")}"`);
  if (name !== undefined && !Object.hasOwn(WORKS, name)) throw new Error(`There is no work "${name}"`);
  const works = name === undefined ? ALL_WORKS : [name as Work];

  const until = ENDS.find((stage) => stage === values.until);
  if (values.until !== undefined && until === undefined) {
    throw new Error(`A run can't end at "${values.until}", only at: ${ENDS.join(", ")}`);
  }
  return { works, until, review: values.review };
}

function readCommandOrExit() {
  try {
    return readCommand(process.argv.slice(2));
  } catch (error) {
    console.error(`${reasonOf(error)}\n\n${USAGE}`);
    process.exit(1);
  }
}

const { works, until, review } = readCommandOrExit();
const [work, ...others] = works;
if (work !== undefined && others.length === 0) {
  endWithStarter();
  const verdict = await playRun(work, { until, review });
  if (verdict) handOn(verdict.lastLine);
  process.exitCode = verdict?.exitCode ?? 1;
} else {
  const options = [...(review ? ["--review"] : []), ...(until === undefined ? [] : ["--until", until])];
  process.exitCode = await playSideBySide(works, options);
}
