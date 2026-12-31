import { setTimeout as sleep } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { reasonOf } from "../shared/reason-of";
import { continueRunRpc } from "../shared/run";
import type { StageId } from "../shared/stages";
import { agentText } from "./agent-texts";
import type { Start } from "./catch-up";
import { type Chat, readChat } from "./chat";
import { whyNotContinued } from "./child-workspaces";
import { addNews, isNews, NOTHING, tellOfItsAgents, valuesOfItsAgents } from "./its-agents";
import { isUnconfirmed, type Messages } from "./messages";
import type { Moving } from "./move-on";
import type { Settings } from "./parts";
import type { PaseoAgents } from "./paseo-agents";
import {
  findAgent,
  findStageAgent,
  isLeftOut,
  isStageAgent,
  nameOfChild,
  type OfItsAgents,
  openRound,
  type RunStore,
  type StoredAgent,
  type StoredChild,
  type StoredRun,
  withChildren,
} from "./run-store";
import { valuesOfUnheard } from "./start-agents";
import { findRowFaults } from "./start-checks";
import { hitUsageLimit, isAtWork, readOwnState, readState } from "./states";
import type { Stopping } from "./stop-run";
import { endElapsedTimeOfChild, liftStop } from "./turns";

// Paseo tells an agent two seconds later that a turn of its child agent has ended, also when that was stopped.
const NEWS_TAKES_MS = 2_500;

const LONGEST_WAIT_MS = 20_000;

type ChildWorkspace = NonNullable<StoredRun["childWorkspaces"]>[number];

// Paseo ends a call after 30 seconds. What the run still needs goes on without it.
const ANSWER_MS = 25_000;

const carryOn = (agent: StoredAgent | StoredChild, ofItsAgents: OfItsAgents, unread: string[]) => {
  const { lastTurn } = agent;
  const wasHeld = lastTurn?.code === "held";
  return agentText("messages/after-continue", {
    wasHeld,
    hasFailed: lastTurn?.kind === "failed" && !wasHeld,
    // Most messages of providers end with a full stop of their own.
    failure: lastTurn?.message?.trim().replace(/\.$/, "") ?? null,
    hasQuestions: isStageAgent(agent) && openRound(agent) !== undefined,
    ...valuesOfUnheard(unread),
    ...valuesOfItsAgents(ofItsAgents),
  });
};

// What an agent is sent, and what of that has to be kept if it doesn't arrive.
interface Letter {
  text: string;
  ofItsAgents: OfItsAgents;
}

interface Others extends Pick<Stopping, "countStops" | "whenNotBeingStopped"> {
  clear: (workspaceId: string) => Promise<void>;
  messages: Messages;
  moving: Moving;
  start: Start;
}

// Returns what continues a run, for the controls that do so too. It resolves to why the run cannot go on, or to `null`.
export function continueRuns(
  server: PluginServerContext,
  runs: RunStore,
  settings: Settings,
  agents: PaseoAgents,
  { clear, messages, moving, start, countStops, whenNotBeingStopped }: Others,
): (workspaceId: string) => Promise<string | null> {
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

  // Clearing also finds out which work is left on the branches of a workspace. The human can have archived one alone.
  async function clearGone(run: StoredRun): Promise<void> {
    const gone = await findGone(run);
    const isUnseen = ({ id, unmerged }: ChildWorkspace) => gone.has(id) && !unmerged;
    if (run.childWorkspaces?.some(isUnseen)) {
      runs.change(run.workspaceId, ({ childWorkspaces }) => {
        for (const workspace of childWorkspaces?.filter(isUnseen) ?? []) workspace.clearing = true;
      });
    }
    await clear(run.workspaceId);
  }

  // What the chats of the agents show that Paseo still has.
  async function readChats(run: StoredRun): Promise<Map<string, Chat>> {
    const created = run.agents
      .filter((agent) => !isLeftOut(agent) && (!agent.finished || agent.openAnswer))
      .flatMap(withChildren);
    const found = await Promise.all(
      created
        .filter((agent) => agent.created)
        .map(async ({ id }): Promise<[string, Chat][]> => {
          try {
            const { isGone } = await agents.look(id);
            return isGone && !findAgent(run, id) ? [] : [[id, await readChat(paseo, id)]];
          } catch (error) {
            console.error(`Could not read what agent ${id} has done:`, error);
            return [];
          }
        }),
    );
    return new Map(found.flat());
  }

  async function continueRun(workspaceId: string): Promise<string | null> {
    const stopsBefore = countStops(workspaceId);
    const refused = await whyNotContinued(paseo, runs, workspaceId);
    if (refused !== null) return refused;
    // An agent that is started sooner lacks the plugin's tools.
    await start.caughtUp;
    const before = runs.get(workspaceId);
    if (!before) return null;
    await waitForNews(before);
    // Only then is it known what is left of the workspaces that went with an archived run.
    await clearGone(before);
    const gone = await findGone(before);
    const chats = await readChats(before);
    const stored = await settings.read();
    const faults = new Map<StageId, Awaited<ReturnType<typeof findRowFaults>>>();
    for (const { stage, startFaults } of before.agents) {
      if (startFaults && !faults.has(stage)) faults.set(stage, await findRowFaults(paseo, stored, stage));
    }

    // The human's last word counts. Nothing waits from here on.
    if (countStops(workspaceId) !== stopsBefore) return null;

    const letters = new Map<string, Letter>();
    // For those that wait on, such as for answers.
    const newsToTell = new Map<string, OfItsAgents>();
    // The last turns of the child agents that are stopped at a usage limit.
    const limits = new Map<string, StoredChild["lastTurn"]>();
    const toSendAgain: string[] = [];
    const toStart: string[] = [];
    // Each with what the human wrote to it that it hasn't read.
    const toStartAnew = new Map<string, string[]>();
    const toPrompt = new Map<string, string[]>();
    const toUnarchive: string[] = [];
    const toArchive: string[] = [];

    const unreadOf = ({ id }: StoredAgent | StoredChild) => chats.get(id)?.unread ?? [];

    // One that answers the human at the moment gets its message after that.
    function write(agent: StoredAgent | StoredChild, news: OfItsAgents): void {
      // What a restart cut off comes first, and is enough if no turn has begun since.
      const isCutOff = isUnconfirmed(agent);
      if (isCutOff) toSendAgain.push(agent.id);
      if (!isCutOff || agent.lastTurn || isNews(news)) {
        letters.set(agent.id, { text: carryOn(agent, news, unreadOf(agent)), ofItsAgents: news });
      }
      if (!isStageAgent(agent) && hitUsageLimit(agent)) limits.set(agent.id, agent.lastTurn);
      // It counts as running from now on.
      delete agent.lastTurn;
      delete agent.byHuman;
    }

    // Whether the human still waits for a reply in its chat.
    const owesReply = (agent: StoredAgent) =>
      unreadOf(agent).length > 0 || (agent.lastTurn?.kind !== "completed" && chats.get(agent.id)?.isInReply);

    // Whether it doesn't know its first prompt. That of a child agent only its parent can repeat.
    const isUnstarted = (agent: StoredAgent | StoredChild) =>
      agent.promptLost || (chats.get(agent.id)?.isPromptUnread ?? false);

    function mayContinue({ report }: StoredAgent, child: StoredChild): boolean {
      const { id, created, stoppedAtWork, notStopped, workspaceId: where } = child;
      if (!created || notStopped || gone.has(where ?? "")) return false;
      const seen = agents.get(id);
      // Whoever archived it is done with it, and a message would bring it back.
      if (seen.isGone) return false;
      return stoppedAtWork || (!report && readOwnState(child, seen) === "failed");
    }

    const { stopped: wasStopped = false } = before;

    // What an agent has to know about its own agents, with what it should have heard earlier.
    function takeNews(run: StoredRun, agent: StoredAgent | StoredChild, news: OfItsAgents): OfItsAgents {
      const { ofItsAgents: earlier } = agent;
      delete agent.ofItsAgents;
      if (!earlier) return news;
      const children = findStageAgent(run, agent.id)?.children ?? [];
      const isAtWorkStill = (childId: string) =>
        children.some((child) => child.id === childId && !agents.get(childId).isGone && isAtWork(child, [], agents));
      const agentsContinue = earlier.agentsContinue.filter(({ childId }) => isAtWorkStill(childId));
      return addNews({ ...earlier, agentsContinue }, news);
    }

    function continueChildren(run: StoredRun, agent: StoredAgent): Map<string, OfItsAgents> {
      const continued = agent.children.filter((child) => mayContinue(agent, child));
      const unstarted = continued.filter(isUnstarted);
      const newsFor = (parentId: string): OfItsAgents => ({
        ...NOTHING,
        wasStopped,
        agentsContinue: continued
          .filter((child) => child.parentId === parentId && !unstarted.includes(child))
          .map((child) => ({ child: nameOfChild(child), childId: child.id })),
        unstarted: unstarted.filter((child) => child.parentId === parentId).map(nameOfChild),
      });
      const news = new Map([agent, ...agent.children].map(({ id }) => [id, newsFor(id)]));
      for (const child of unstarted) {
        toArchive.push(child.id);
        child.lastTurn = { kind: "canceled" };
        child.promptLost = true;
        endElapsedTimeOfChild(child);
      }
      for (const child of continued) {
        if (unstarted.includes(child)) continue;
        write(child, takeNews(run, child, news.get(child.id) ?? NOTHING));
        delete child.cleared;
        // It could not be cleared after an archive, and is in use again.
        const workspace = run.childWorkspaces?.find((one) => one.id === child.workspaceId);
        delete workspace?.clearing;
        delete workspace?.kept;
      }
      for (const child of agent.children) {
        const its = news.get(child.id);
        // One that has ended its own turn may never look after them otherwise.
        const { isGone } = agents.get(child.id);
        if (its?.unstarted.length && !continued.includes(child) && !isGone) newsToTell.set(child.id, its);
      }
      return news;
    }

    // Tells of the workspaces that are gone once.
    function whatIsLost(run: StoredRun, { children, report }: StoredAgent): Partial<OfItsAgents> {
      const lost = children.filter(
        ({ cleared, stoppedAtWork, workspaceId: where }) =>
          gone.has(where ?? "") &&
          // Those of one that has reported are cleared at the end of its stage, and nobody needs them again. The human can
          // also have archived the workspace of one that was at work.
          (stoppedAtWork || (cleared && !report)),
      );
      const branches = (run.childWorkspaces ?? [])
        .filter((workspace) => lost.some((child) => child.workspaceId === workspace.id))
        .flatMap(({ unmerged = [] }) => unmerged);
      const isCutOff = lost.some(({ stoppedAtWork }) => stoppedAtWork);
      for (const child of lost) delete child.cleared;
      return isCutOff || branches.length > 0 ? { workspacesGone: true, branches: [...new Set(branches)] } : {};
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
      const ofChildren = { ...NOTHING, ...continueChildren(run, agent).get(id) };
      const hasFailed = readState(run, agent, agents).failure.length > 0;
      const goesOn = (stoppedAtWork && !notStopped) || hasFailed;
      const news = takeNews(run, agent, { ...ofChildren, ...whatIsLost(run, agent) });
      if (goesOn && isUnstarted(agent)) {
        // Claude can't go on with a conversation that it hasn't saved. One that somebody has talked with since is saved,
        // and one whose program still runs needs no file.
        const isLost = agents.get(id).isClosed && !chats.get(id)?.hasWork;
        (isLost ? toStartAnew : toPrompt).set(id, unreadOf(agent));
      } else if (openRound(agent) && !(goesOn && owesReply(agent))) {
        // The answers bring it back, so it waits for them again.
        if (agent.lastTurn?.kind === "failed") delete agent.lastTurn;
        if (agents.get(id).isGone) toUnarchive.push(id);
        if (isNews(news)) newsToTell.set(id, news);
      } else if (goesOn) {
        write(agent, news);
      } else if (news.workspacesGone || news.unstarted.length > 0 || news.unreached.length > 0) {
        // It waits for these agents, or for the human.
        newsToTell.set(id, news);
      }
    }

    const continued = runs.change(workspaceId, (run) => {
      // Before anything is sent, because turns in a stopped run are cancelled.
      liftStop(run);
      for (const agent of run.agents) {
        if (isLeftOut(agent)) continue;
        // For anything else, one that has reported would only get in the way of the active stage.
        const wasCutOff = agent.stoppedAtWork || agent.lastTurn?.kind === "failed" || isUnconfirmed(agent);
        const owesAnswer = agent.openAnswer && wasCutOff && !agent.dismissed;
        if (!agent.report || owesAnswer) continueAgent(run, agent);
        // A message to it that a restart cut off has nothing more to bring about.
        else if (isUnconfirmed(agent) && !agent.inTurn && !agent.finished) {
          delete agent.sending;
          agent.lastTurn ??= { kind: "canceled" };
        }
        // Before the next start of the plugin, nothing sends what is left behind.
        const isLeftBehind = (child: StoredChild) =>
          isUnconfirmed(child) && !toSendAgain.includes(child.id) && !messages.isUnderWay(child.id);
        if (agent.report) agent.children.filter(isLeftBehind).forEach(endElapsedTimeOfChild);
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
    for (const [id, unread] of toStartAnew) moving.startAnew(workspaceId, id, unread);
    for (const id of toArchive) {
      paseo.agents
        .ref(id)
        .archive()
        .catch((error: unknown) => console.error(`Could not archive agent ${id}:`, error));
    }
    for (const id of toUnarchive) {
      paseo.agents
        .ref(id)
        .unarchive()
        .catch((error: unknown) => console.error(`Could not unarchive agent ${id}:`, error));
    }
    for (const id of toSendAgain) void messages.sendAgain(id);

    async function noteUnreached(id: string, error: unknown): Promise<void> {
      const message = reasonOf(error);
      let parentId: string | undefined;
      let name = "";
      runs.changeAnyAgent(id, (agent) => {
        if (!isStageAgent(agent)) {
          // It is still stopped at its usage limit, or at one that it has hit since. Continue is offered for it.
          agent.lastTurn ??= limits.get(id);
          if (hitUsageLimit(agent)) return;
          ({ parentId } = agent);
          name = nameOfChild(agent);
        }
        // So that the human sees it and can try again.
        agent.lastTurn = { kind: "failed", message };
      });
      // The run doesn't wait for the answer of one that has reported.
      moving.moveOn(id);
      // It has just heard that this agent goes on.
      if (parentId === undefined) return;
      await tellOfItsAgents(runs, agents, messages, parentId, { ...NOTHING, wasStopped, unreached: [name] });
    }
    const reach = (id: string, sent: Promise<void>) =>
      void sent
        .catch((error: unknown) => noteUnreached(id, error))
        .catch((error: unknown) => console.error(`Could not note that agent ${id} was not reached:`, error));
    for (const [id, unread] of toPrompt) reach(id, moving.promptAgain(id, unread));
    for (const [id, { text, ofItsAgents }] of letters) reach(id, messages.send(id, text, { ofItsAgents }));
    for (const [id, news] of newsToTell) void tellOfItsAgents(runs, agents, messages, id, news);
    return null;
  }

  server.handle(continueRunRpc, async ({ workspaceId }) => {
    const continued = continueRun(workspaceId);
    continued.catch((error: unknown) => console.error(`Could not continue the run of ${workspaceId}:`, error));
    return { refused: await Promise.race([continued, sleep(ANSWER_MS, null, { ref: false })]) };
  });
  return continueRun;
}
