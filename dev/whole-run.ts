// The whole-run harness: plays a run with a real Claude in a throwaway Paseo, from `/deliver` on.
import { parseArgs } from "node:util";
import { reasonOf } from "../shared/reason-of.ts";
import { ROUTES, type StageId } from "../shared/stages.ts";
import { playRun } from "./whole-run/run.ts";
import { endWithStarter, handOn, playSideBySide } from "./whole-run/side-by-side.ts";
import { type Work, WORKS } from "./whole-run/works.ts";

const ALL_WORKS = Object.keys(WORKS) as Work[];

const stagesOf = (work: Work): readonly StageId[] => ROUTES[WORKS[work].route];

// The stages at which a run can end with each of these works.
const endsOf = (works: Work[]): StageId[] =>
  stagesOf(works[0]!).filter((stage) => works.every((work) => stagesOf(work).indexOf(stage) > 0));

const USAGE = `node dev/whole-run.ts [rooms|calendar] [--until <stage>]

rooms, calendar  the work, with its answers in docs/tech/whole-run-sheet.md; both side by side if left out
--until <stage>  end the run once this stage has started, or the next one if the run skips it:
${ALL_WORKS.map((work) => `                 ${work}: ${endsOf([work]).join(", ")}`).join("\n")}
                 both: ${endsOf(ALL_WORKS).join(", ")}

It costs money, and lends your Claude and GitHub logins to the throwaway Paseo of each run until it is deleted.`;

// Throws for everything that it can't do.
function readCommand(args: string[]): { works: Work[]; until?: StageId } {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { until: { type: "string" } } });
  const [name, ...rest] = positionals;
  if (rest.length > 0) throw new Error(`Only one work can be named, not "${positionals.join(" ")}"`);
  if (name !== undefined && !Object.hasOwn(WORKS, name)) throw new Error(`There is no work "${name}"`);
  const works = name === undefined ? ALL_WORKS : [name as Work];

  const ends = endsOf(works);
  const until = ends.find((stage) => stage === values.until);
  if (values.until !== undefined && until === undefined) {
    const run = name === undefined ? "Both works" : `The work "${name}"`;
    throw new Error(`${run} can't end at "${values.until}", only at: ${ends.join(", ")}`);
  }
  return { works, until };
}

function readCommandOrExit() {
  try {
    return readCommand(process.argv.slice(2));
  } catch (error) {
    console.error(`${reasonOf(error)}\n\n${USAGE}`);
    process.exit(1);
  }
}

const { works, until } = readCommandOrExit();
const [work, ...others] = works;
if (work !== undefined && others.length === 0) {
  endWithStarter();
  const verdict = await playRun(work, until);
  if (verdict) handOn(verdict.lastLine);
  process.exitCode = verdict?.exitCode ?? 1;
} else {
  process.exitCode = await playSideBySide(works, until === undefined ? [] : ["--until", until]);
}
