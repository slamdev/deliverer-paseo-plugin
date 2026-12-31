import { isDeepStrictEqual } from "node:util";
import {
  type AgentToolDefinition,
  type AgentToolResult,
  defineAgentTool,
  type PluginServerContext,
} from "@getpaseo/plugin/server";
import { agentText } from "./agent-texts";
import { readBranches } from "./branches";
import { untouchedCopies } from "./copied-config";
import { noLongerWaits } from "./dismiss";
import { currentBranch, defaultBranches, git, uncommittedFiles, wasRenamed } from "./git";
import { endTicket } from "./map-tickets";
import { findFault, type Reference } from "./references";
import { isUnconfirmed } from "./messages";
import { findAgent, openRound, type Report, type RunStore, type StoredAgent, type StoredRun } from "./run-store";
import { findStage } from "./stages";

type Paseo = PluginServerContext["paseo"];

interface Worktree {
  root: string;
  branch: string | null;
  branchCreated: string | null;
  runBranch: string | undefined;
  isRunBranch: boolean;
  fault: string | null;
  uncommitted: string[];
}

type RunBranch = Pick<StoredRun, "branch" | "startedOn">;

async function isRunBranch(root: string, branch: string, { branch: known, startedOn }: RunBranch): Promise<boolean> {
  const before = known ?? startedOn;
  if (before === undefined || branch === before || (await wasRenamed(root, before, branch))) return true;
  if (known !== undefined || (await git(root, "show-ref", "--verify", `refs/heads/${before}`)) !== null) return false;
  // Paseo renames the branch early in a run, and a repository without a history of names doesn't tell to what.
  return !(await defaultBranches(root)).includes(branch);
}

export async function lookAtWorktree(
  directory: string,
  run: RunBranch | undefined,
  references: Reference[],
): Promise<Worktree> {
  const root = (await git(directory, "rev-parse", "--show-toplevel")) ?? directory;
  const branch = await currentBranch(root);
  const [{ files }, copies] = await Promise.all([uncommittedFiles(root), untouchedCopies(root, directory)]);
  return {
    root,
    branch,
    branchCreated: (branch !== null && (await readBranches(root)).get(branch)?.created) || null,
    runBranch: run?.branch ?? run?.startedOn,
    isRunBranch: branch !== null && (await isRunBranch(root, branch, run ?? {})),
    fault: await findFault(references, root),
    uncommitted: files.filter((file) => !copies.includes(file)),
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
  delete agent.openAnswer;
  if (agent.ticket) endTicket(run, agent.ticket.reference);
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
  messageWaits: boolean,
): AgentToolResult {
  if (agent.dismissed) return refuse(noLongerWaits(agent.dismissed));
  if (agent.report) {
    const { outcome, complete, merged, ending } = agent.report;
    // An update of the plugin can cut off a call that was already stored, and the agent then calls again.
    // The title of the spec doesn't count, because the agent may word it anew, and an earlier version stored none.
    if (isDeepStrictEqual({ ...agent.report, title: undefined }, { ...report, title: undefined })) {
      return { text: "This was already accepted. End your turn." };
    }
    const first = [
      ...(complete ? ["that the map is complete"] : []),
      ...(outcome ? [outcome] : []),
      ...(merged ? ["merged"] : []),
      ...(ending ? [ending] : []),
      ...references(agent.report).map(({ value }) => value),
    ];
    return refuse(
      `this stage already reported ${first.join(", ")} and the run has moved on. Tell the user what changed. They can pass it on to the next stage or retry that stage.`,
    );
  }
  // Also in a stopped run, because Continue tells an agent with open questions nothing of the report.
  const open = openRound(agent)?.questions.length;
  if (open) {
    return refuse(
      `the user has not answered ${open} of your questions. Wait for the answers, or close questions that no longer matter with an empty \`deliverer_ask\`, then report again.`,
    );
  }
  if (run.stopped) {
    // So that Continue tells it.
    agent.stoppedAtWork = true;
    return refuse(
      "the user stopped this run. Leave everything as it is, tell the user that you are ready to report, and end your turn. Report again when the run is continued.",
    );
  }
  if (messageWaits) {
    return refuse("a message waits for you. End your turn to receive it. Do what it asks, then report again.");
  }
  const { branch, runBranch, isRunBranch, fault, uncommitted } = worktree;
  if (branch === null || !isRunBranch) {
    const other = runBranch ? `, but the run's branch is ${runBranch}` : "";
    return refuse(
      `this worktree is on ${branch ?? "no branch"}${other}. Another agent may be using it. Switch it back without losing anyone's changes, then report again.`,
    );
  }
  if (fault) return refuse(`${fault} Correct it and report again.`);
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

// Whether something that the agent has not read yet comes with its next turn. What Paseo holds back comes only with yet
// another message.
async function findWaiting(paseo: Paseo, runs: RunStore, agentId: string): Promise<boolean> {
  const { items } = await paseo.agents.ref(agentId).queue.list();
  if (items.some(({ state, held, sender }) => state === "queued" && !held && sender.kind === "user")) return true;
  const agent = findAgent(runs.findByAgent(agentId), agentId);
  // Those that Paseo's queue doesn't have.
  return agent !== undefined && (isUnconfirmed(agent) || (agent.humanWrote ?? []).some(({ how }) => how !== "queued"));
}

// Nothing waits for it, because a name must not hold up the run.
function rename(paseo: Paseo, workspaceId: string, title: string): void {
  paseo.workspaces
    .ref(workspaceId)
    .setTitle(title)
    .catch((error: unknown) => console.error(`Could not rename workspace ${workspaceId}:`, error));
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
    description: agentText("tools/report"),
    input: fields,
    async execute(report, { agent: { id, cwd }, paseo }) {
      const worktree = await lookAtWorktree(cwd, runs.findByAgent(id), references(report));
      const messageWaits = await findWaiting(paseo, runs, id);
      let result = refuse("this agent belongs to no run.");
      let accepted: { workspaceId: string; title: string | undefined } | undefined;
      runs.changeAgent(id, (agent, run) => {
        const hadReported = agent.report !== undefined;
        result = answer(run, agent, report, worktree, references, messageWaits);
        if (!hadReported && agent.report) accepted = { workspaceId: run.workspaceId, title: agent.report.title };
      });
      // Not for the same report again, because the human may have renamed the workspace since.
      if (accepted?.title !== undefined) rename(paseo, accepted.workspaceId, accepted.title);
      afterReport(id);
      return result;
    },
  });
}
