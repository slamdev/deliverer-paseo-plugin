// The whole-run harness: plays a run with a real Claude in a throwaway Paseo, from `/deliver` on.
import { parseArgs } from "node:util";
import { reasonOf } from "../shared/reason-of.ts";
import { type Route, ROUTES, type StageId } from "../shared/stages.ts";
import { playRun } from "./whole-run/run.ts";

const USAGE = `node dev/whole-run.ts simple --until <stage>

simple           the work and the answers under "Simple" in docs/tech/whole-run-sheet.md
--until <stage>  end the run once this stage has started: ${ROUTES.simple.slice(1).join(", ")}

It costs money, and lends your Claude and GitHub logins to the throwaway Paseo until it is deleted.`;

// Throws for everything that it can't do.
function readCommand(args: string[]): { route: Route; until: StageId } {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { until: { type: "string" } } });
  const [name = "", ...rest] = positionals;
  if (rest.length > 0) throw new Error(`Only one route can be named, not "${positionals.join(" ")}"`);
  if (name === "") throw new Error("Both routes at once can't be played yet. Name one");
  if (!Object.hasOwn(ROUTES, name)) throw new Error(`There is no route "${name}"`);
  const route = name as Route;

  if (values.until !== undefined) {
    const [first, ...later]: readonly StageId[] = ROUTES[route];
    if (values.until === first) throw new Error(`"${first}" starts the run, so the run can't end there`);
    if (!later.some((stage) => stage === values.until)) {
      throw new Error(`The route "${route}" has no stage "${values.until}". It can end at: ${later.join(", ")}`);
    }
  }
  if (route === "complex") throw new Error("The Complex route can't be played yet");
  if (values.until === undefined) throw new Error("A run to its end can't be played yet. Name a stage with --until");
  return { route, until: values.until as StageId };
}

function readCommandOrExit() {
  try {
    return readCommand(process.argv.slice(2));
  } catch (error) {
    console.error(`${reasonOf(error)}\n\n${USAGE}`);
    process.exit(1);
  }
}

const { route, until } = readCommandOrExit();
process.exitCode = (await playRun(route, until)) ? 0 : 1;
