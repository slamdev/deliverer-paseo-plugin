import { setTimeout as sleep } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { reasonOf } from "../shared/reason-of";
import { continueRunRpc } from "../shared/run";
import type { StageId } from "../shared/stages";
import type { Start } from "./catch-up";
import type { Messages } from "./messages";
import type { Moving } from "./move-on";
import type { Settings } from "./parts";
import type { PaseoAgents } from "./paseo-agents";
import {
  findAgent,
  isLeftOut,
  isStageAgent,
  openRound,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  type StoredRun,
  withChildren,
} from "./run-store";
import { findRowFaults } from "./start-checks";
import { hitUsageLimit, readOwnState, readState } from "./states";
import type { Stopping } from "./stop-run";

// Paseo tells an agent two seconds later that a turn of its child agent has ended, also when that was stopped.
const NEWS_TAKES_MS = 2_500;

// A call may take 30 seconds.
const LONGEST_WAIT_MS = 20_000;

const WAIT_FOR_AGENTS =
  "Your agents were stopped with you and are continuing too. Wait for them instead of starting new ones.";

function carryOn({ lastTurn }: StoredAgent | StoredChild): string {
  // Most messages of providers end with a full stop of their own.
  const why = lastTurn?.message?.trim().replace(/\.$/, "");
  const what =
    lastTurn?.kind === "failed"
      ? `Your last turn failed${why ? `: ${why}` : ""}. The user has now continued this run.`
      : "The user stopped this run and has now continued it.";
  return `${what} Carry on where you left off. A command that was cut off has to be started again.`;
}

const startAnew = (branches: string[]) =>
  branches.length > 0
    ? `The workspaces of your agents are gone. Their work is on these branches: ${branches.join(", ")}. Start new agents from them.`
    : "The workspaces of your agents are gone, and no work of theirs is left outside this branch. Start new agents.";

interface Others extends Pick<Stopping, "countStops" | "whenNotBeingStopped"> {
  clear: (workspaceId: string) => Promise<void>;
  messages: Messages;
  moving: Moving;
  start: Start;
}

// Returns what continues a run, for the controls that do so too.
export function continueRuns(
  server: PluginServerContext,
  runs: RunStore,
  settings: Settings,
  agents: PaseoAgents,
  { clear, messages, moving, start, countStops, whenNotBeingStopped }: Others,
): (workspaceId: string) => Promise<void> {
  const { paseo } = server;

  // When a turn of a child agent last ended in a stopped run, by workspace.
  const lastEnd = new Map<string, number>();
  server.addHook("agent.turn.after", async ({ agent: { id } }) => {
    const run = runs.findByAgent(id);
    if (run?.stopped && !findAgent(run, id)) lastEnd.set(run.workspaceId, Date.now());
  });

  // As long as the run is stopped, the news that a child agent was stopped starts no turn that lasts. Later, it would let
  // its parent start another one in its place. Each level of child agents brings news of its own.
  async function waitForNews({ workspaceId, agents: stageAgents }: StoredRun): Promise<void> {
    const ids = stageAgents.flatMap(withChildren).map(({ id }) => id);
    const givesUp = Date.now() + LONGEST_WAIT_MS;
    for (;;) {
      // Paseo also loses a message to an agent that is being stopped, for example because such news has just woken it.
      await Promise.all(ids.map(whenNotBeingStopped));
      const left = Math.min((lastEnd.get(workspaceId) ?? 0) + NEWS_TAKES_MS, givesUp) - Date.now();
      if (left <= 0 || !runs.get(workspaceId)?.stopped) return;
      await sleep(left);
    }
  }

  // The ids of the workspaces of child agents that Paseo no longer has.
  async function findGone(run: StoredRun): Promise<Set<string>> {
    const ids = new Set(run.agents.flatMap(({ children }) => children.flatMap(({ workspaceId }) => workspaceId ?? [])));
    const found = await Promise.all(
      [...ids].map(async (id) => ((await paseo.workspaces.ref(id).refresh()) ? [] : [id])),
    );
    return new Set(found.flat());
  }

  async function continueRun(workspaceId: string): Promise<void> {
    const stopsBefore = countStops(workspaceId);
    // An agent that is started sooner lacks the plugin's tools.
    await start.caughtUp;
    const before = runs.get(workspaceId);
    if (!before) return;
    await waitForNews(before);
    // Only then is it known what is left of the workspaces that went with an archived run.
    await clear(workspaceId);
    const gone = await findGone(before);
    const stored = await settings.read();
    const faults = new Map<StageId, Awaited<ReturnType<typeof findRowFaults>>>();
    for (const { stage, startFaults } of before.agents) {
      if (startFaults && !faults.has(stage)) faults.set(stage, await findRowFaults(paseo, stored, stage));
    }

    // The human's last word counts. Nothing waits from here on.
    if (countStops(workspaceId) !== stopsBefore) return;

    const texts = new Map<string, string>();
    // The last turns of the child agents that are stopped at a usage limit.
    const limits = new Map<string, StoredChild["lastTurn"]>();
    const toSendAgain: string[] = [];
    const toStart: string[] = [];
    const toUnarchive: string[] = [];

    // One that answers the human at the moment gets its message after that.
    function write(agent: StoredAgent | StoredChild, text: string): void {
      // What a restart cut off comes first, and is enough if no turn has begun since.
      if (agent.sending) toSendAgain.push(agent.id);
      if (!agent.sending || agent.lastTurn) texts.set(agent.id, text);
      if (!isStageAgent(agent) && hitUsageLimit(agent)) limits.set(agent.id, agent.lastTurn);
      // It counts as running from now on.
      delete agent.lastTurn;
      delete agent.byHuman;
    }

    const isContinued = (agentId: string) => texts.has(agentId) || toSendAgain.includes(agentId);

    function continueChild({ childWorkspaces = [] }: StoredRun, { report }: StoredAgent, child: StoredChild): void {
      const { id, created, stoppedAtWork, notStopped, workspaceId: where } = child;
      if (!created || notStopped || gone.has(where ?? "")) return;
      const seen = agents.get(id);
      // The agent that started a failed one archives it when it is done with it.
      const hasFailed = !report && !seen.isGone && readOwnState(child, seen) === "failed";
      if (!stoppedAtWork && !hasFailed) return;
      write(child, carryOn(child));
      delete child.cleared;
      // It could not be cleared after an archive, and is in use again.
      const workspace = childWorkspaces.find((one) => one.id === where);
      delete workspace?.clearing;
      delete workspace?.kept;
    }

    // Tells of the workspaces that are gone once.
    function whatOfItsAgents(run: StoredRun, { id, children, report }: StoredAgent): string[] {
      const lost = children.filter(
        ({ cleared, stoppedAtWork, workspaceId: where }) =>
          cleared &&
          gone.has(where ?? "") &&
          // The others of one that has reported are cleared at the end of its stage, and nobody needs them again.
          (!report || stoppedAtWork),
      );
      const branches = (run.childWorkspaces ?? [])
        .filter((workspace) => lost.some((child) => child.workspaceId === workspace.id))
        .flatMap(({ unmerged = [] }) => unmerged);
      const isCutOff = lost.some(({ stoppedAtWork }) => stoppedAtWork);
      for (const child of lost) delete child.cleared;
      if (isCutOff || branches.length > 0) return [startAnew([...new Set(branches)])];
      return children.some((child) => child.parentId === id && isContinued(child.id)) ? [WAIT_FOR_AGENTS] : [];
    }

    function continueAgent(run: StoredRun, agent: StoredAgent): void {
      const { id, stage, created, startFaults, stoppedAtWork, notStopped } = agent;
      if (startFaults) {
        const today = faults.get(stage);
        if (!today) return;
        if (today.length > 0) {
          agent.startFaults = today;
        } else {
          delete agent.startFaults;
          toStart.push(id);
        }
        return;
      }
      if (!created) {
        toStart.push(id);
        return;
      }
      for (const child of agent.children) continueChild(run, agent, child);
      const hasFailed = readState(run, agent, agents).failure.length > 0;
      if (openRound(agent)) {
        // The answers bring it back, so it waits for them again.
        if (agent.lastTurn?.kind === "failed") delete agent.lastTurn;
        if (agents.get(id).isGone) toUnarchive.push(id);
      } else if ((stoppedAtWork && !notStopped) || hasFailed) {
        write(agent, [carryOn(agent), ...whatOfItsAgents(run, agent)].join("\n\n"));
      }
    }

    const continued = runs.change(workspaceId, (run) => {
      // Before anything is sent, because turns in a stopped run are cancelled.
      delete run.stopped;
      for (const agent of run.agents) {
        if (isLeftOut(agent)) continue;
        // For anything else, one that has reported would only get in the way of the active stage.
        const owesAnswer = agent.openAnswer && agent.stoppedAtWork && !agent.dismissed;
        if (!agent.report || owesAnswer) continueAgent(run, agent);
        // A message to it that a restart cut off has nothing more to bring about.
        else if (agent.sending && !agent.inTurn && !agent.finished) {
          delete agent.sending;
          agent.lastTurn ??= { kind: "canceled" };
        }
      }
      for (const stageAgent of run.agents) {
        for (const agent of withChildren(stageAgent)) {
          // Of one that the run no longer waits for, nothing goes on.
          if (!stageAgent.dismissed) delete agent.stoppedAtWork;
          delete agent.notStopped;
        }
      }
    });

    for (const { id, report, finished } of continued.agents) if (report && !finished) moving.moveOn(id);
    for (const id of toStart) moving.startAgain(workspaceId, id);
    for (const id of toUnarchive) {
      paseo.agents
        .ref(id)
        .unarchive()
        .catch((error: unknown) => console.error(`Could not unarchive agent ${id}:`, error));
    }
    for (const id of toSendAgain) void messages.sendAgain(id);
    for (const [id, text] of texts) {
      messages.send(id, text).catch((error: unknown) => {
        const message = reasonOf(error);
        runs.changeAnyAgent(id, (agent) => {
          if (!isStageAgent(agent)) {
            // It is still stopped at its usage limit, or at one that it has hit since.
            agent.lastTurn ??= limits.get(id);
            if (hitUsageLimit(agent)) return;
          }
          // So that the human sees it and can try again.
          agent.lastTurn = { kind: "failed", message };
        });
        // The run doesn't wait for the answer of one that has reported.
        moving.moveOn(id);
      });
    }
  }

  server.handle(continueRunRpc, async ({ workspaceId }) => {
    await continueRun(workspaceId);
    return {};
  });
  return continueRun;
}
