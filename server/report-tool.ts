import { isDeepStrictEqual } from "node:util";
import { type AgentToolDefinition, type AgentToolResult, defineAgentTool } from "@getpaseo/plugin/server";
import { readBranches } from "./branches";
import { noLongerWaits } from "./dismiss";
import { currentBranch, git, uncommittedFiles, wasRenamed } from "./git";
import { closeTicket } from "./map-tickets";
import { findFault, type Reference } from "./references";
import { openRound, type Report, type RunStore, type StoredAgent, type StoredRun } from "./run-store";
import { findStage } from "./stages";

interface Worktree {
  root: string;
  branch: string | null;
  branchCreated: string | null;
  // Whether that is the run's branch.
  isRunBranch: boolean;
  fault: string | null;
  uncommitted: string[];
}

export async function lookAtWorktree(
  directory: string,
  runBranch: string | undefined,
  references: Reference[],
): Promise<Worktree> {
  const root = (await git(directory, "rev-parse", "--show-toplevel")) ?? directory;
  const branch = await currentBranch(root);
  return {
    root,
    branch,
    branchCreated: (branch !== null && (await readBranches(root)).get(branch)?.created) || null,
    isRunBranch: branch !== null && (!runBranch || branch === runBranch || (await wasRenamed(root, runBranch, branch))),
    fault: await findFault(references, root),
    uncommitted: (await uncommittedFiles(root)).files,
  };
}

const refuse = (why: string): AgentToolResult => ({ isError: true, text: `Not accepted: ${why}` });

// Stores a report that passed every check, with the branch that it was made on.
export function accept(
  run: StoredRun,
  agent: StoredAgent,
  report: Report,
  branch: string,
  { root, branchCreated }: Worktree,
): void {
  agent.report = report;
  // The report is the answer to what this turn began with.
  if (agent.openAnswer === "last turn") delete agent.openAnswer;
  if (agent.ticket && report.outcome === "closed") closeTicket(run, agent.ticket.reference);
  run.branch = branch;
  if (branchCreated === null) delete run.branchCreated;
  else run.branchCreated = branchCreated;
  run.root = root;
}

// Changes the run and its agent according to the answer.
function answer(
  run: StoredRun,
  agent: StoredAgent,
  report: Report,
  worktree: Worktree,
  references: (report: Report) => Reference[],
): AgentToolResult {
  if (agent.dismissed) return refuse(noLongerWaits(agent.dismissed));
  if (agent.report) {
    const { outcome, complete } = agent.report;
    // An update of the plugin can cut off a call that was already stored, and the agent then calls again.
    if (isDeepStrictEqual(agent.report, report)) return { text: "This was already accepted. End your turn." };
    const first = [
      ...(complete ? ["that the map is complete"] : []),
      ...(outcome ? [outcome] : []),
      ...references(agent.report).map(({ value }) => value),
    ];
    return refuse(
      `this stage already reported ${first.join(", ")} and the run has moved on. Tell the user what changed. They can pass it on to the next stage or retry that stage.`,
    );
  }
  if (run.stopped) {
    return refuse(
      "the user stopped this run. Leave everything as it is, tell the user that you are ready to report, and end your turn. Report again when the run is continued.",
    );
  }
  const { branch, isRunBranch, fault, uncommitted } = worktree;
  if (branch === null || !isRunBranch) {
    const other = run.branch ? `, but the run's branch is ${run.branch}` : "";
    return refuse(
      `this worktree is on ${branch ?? "no branch"}${other}. Another agent may be using it. Switch it back without losing anyone's changes, then report again.`,
    );
  }
  if (fault) return refuse(`${fault} Correct it and report again.`);
  const open = openRound(agent)?.questions.length;
  if (open) {
    return refuse(
      `the user has not answered ${open} of your questions. Wait for the answers, or close questions that no longer matter with an empty \`deliverer_ask\`, then report again.`,
    );
  }
  // Last, because it is said only once. On Work the map, they may be another agent's, which is still at work on them.
  if (agent.stage !== "workTheMap" && uncommitted.length > 0 && !agent.heardOfFiles) {
    agent.heardOfFiles = true;
    return {
      isError: true,
      text: `Not accepted yet: these files are not committed: ${uncommitted.join(", ")}. Commit those that this stage changed, then report again. Leave files that are not yours. The next report is accepted with them.`,
    };
  }
  accept(run, agent, report, branch, worktree);
  return { text: "Accepted. The run moves on without you. End your turn." };
}

// `afterReport` is called for refused reports too.
export function createReportTool(
  runs: RunStore,
  agent: StoredAgent,
  afterReport: (agentId: string) => void,
): AgentToolDefinition {
  const { fields, references } = findStage(agent).report;
  return defineAgentTool({
    name: "deliverer_report",
    description:
      "Report what your stage has produced, once it is published and committed. The run moves on at that moment.",
    input: fields,
    async execute(report, { agent: { id, cwd } }) {
      const worktree = await lookAtWorktree(cwd, runs.findByAgent(id)?.branch, references(report));
      let result = refuse("this agent belongs to no run.");
      runs.changeAgent(id, (agent, run) => {
        result = answer(run, agent, report, worktree, references);
      });
      afterReport(id);
      return result;
    },
  });
}
