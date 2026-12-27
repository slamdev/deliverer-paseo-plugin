// The whole-run harness: plays a run with a real Claude in a throwaway Paseo, from `/deliver` on.
import { parseArgs } from "node:util";
import { reasonOf } from "../shared/reason-of.ts";
import { type Route, ROUTES, type StageId } from "../shared/stages.ts";
import { playRun } from "./whole-run/run.ts";
import { endWithStarter, handOn, playSideBySide } from "./whole-run/side-by-side.ts";

const ALL_ROUTES = Object.keys(ROUTES) as Route[];

// The stages at which a run can end on each of these routes.
const endsOf = (routes: Route[]): StageId[] =>
  ROUTES[routes[0]!].filter((stage) =>
    routes.every((route) => (ROUTES[route] as readonly StageId[]).indexOf(stage) > 0),
  );

const USAGE = `node dev/whole-run.ts [simple|complex] [--until <stage>]

simple, complex  the route, with its work and answers in docs/tech/whole-run-sheet.md; both side by side if left out
--until <stage>  end the run once this stage has started, or the next one if the run skips it:
${ALL_ROUTES.map((route) => `                 ${route}: ${endsOf([route]).join(", ")}`).join("\n")}
                 both: ${endsOf(ALL_ROUTES).join(", ")}

It costs money, and lends your Claude and GitHub logins to the throwaway Paseo of each run until it is deleted.`;

// Throws for everything that it can't do.
function readCommand(args: string[]): { routes: Route[]; until?: StageId } {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { until: { type: "string" } } });
  const [name, ...rest] = positionals;
  if (rest.length > 0) throw new Error(`Only one route can be named, not "${positionals.join(" ")}"`);
  if (name !== undefined && !Object.hasOwn(ROUTES, name)) throw new Error(`There is no route "${name}"`);
  const routes = name === undefined ? ALL_ROUTES : [name as Route];

  const ends = endsOf(routes);
  const until = ends.find((stage) => stage === values.until);
  if (values.until !== undefined && until === undefined) {
    const run = name === undefined ? "Both routes" : `The route "${name}"`;
    throw new Error(`${run} can't end at "${values.until}", only at: ${ends.join(", ")}`);
  }
  return { routes, until };
}

function readCommandOrExit() {
  try {
    return readCommand(process.argv.slice(2));
  } catch (error) {
    console.error(`${reasonOf(error)}\n\n${USAGE}`);
    process.exit(1);
  }
}

const { routes, until } = readCommandOrExit();
const [route, ...others] = routes;
if (route !== undefined && others.length === 0) {
  endWithStarter();
  const verdict = await playRun(route, until);
  if (verdict) handOn(verdict.lastLine);
  process.exitCode = verdict?.exitCode ?? 1;
} else {
  process.exitCode = await playSideBySide(routes, until === undefined ? [] : ["--until", until]);
}
