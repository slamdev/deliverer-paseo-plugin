import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { reasonOf } from "../shared/reason-of";
import type { StageId } from "../shared/stages";
import { agentSettings, providerAndModel } from "./agent-config";
import { agentText } from "./agent-texts";
import { ownId } from "./chat";
import type { Messages } from "./messages";
import type { Parts } from "./parts";
import {
  findAgent,
  nameOf,
  type RunStore,
  type StoredAgent,
  type StoredRun,
  type StoredSkills,
  type StoredTicket,
} from "./run-store";
import { type Rows, rowsFor } from "./settings-rows";
import { findStage, firstPrompt } from "./stages";
import { findRowFaults } from "./start-checks";

// Holds the run's workspace, on every agent that the plugin starts.
export const RUN_LABEL = "deliverer/run";

// It is stored before Paseo knows it, because Paseo asks for its tools while it creates it.
export const newAgent = (stage: StageId, skills: StoredSkills, ticket?: StoredTicket): StoredAgent => ({
  id: randomUUID(),
  stage,
  ...(ticket && { ticket }),
  skills,
  created: false,
  rounds: [],
  inTurn: false,
  finished: false,
  startedAt: Date.now(),
  children: [],
});

// The longest title that Paseo takes.
const TITLE_LENGTH = 200;

// What Paseo answers if it was itself restarted during an earlier try. It takes the same id for no other agent then.
const OUTCOME_UNKNOWN = "agent_request_outcome_unknown";

// What Paseo answers if an earlier try asked for something else with this id, also when that one failed.
const ASKED_OTHERWISE = "agent_request_key_conflict";

// How long the agent of an earlier try may take to turn up.
const TURNS_UP_WITHIN_MS = 60_000;

// What Paseo answers while it stops. The next start of the plugin begins such an agent again.
const SHUTTING_DOWN = "Agent manager is shutting down";

// The ids of the agents that Paseo is creating.
const starting = new Set<string>();

type RefusedId = typeof OUTCOME_UNKNOWN | typeof ASKED_OTHERWISE;

interface Retake {
  ifRefused: RefusedId[];
  underNewId(): void;
}

/** The values of the text that repeats what was written to an agent. */
export const valuesOfUnheard = (unheard: string[]) => ({
  someUnheard: unheard.length > 0,
  unheard: unheard.map((message) => ({ message })),
});

// The first prompt, with what the human wrote since an earlier agent or an earlier try got it.
function promptFor({ copies }: Parts, run: StoredRun, agent: StoredAgent, rows: Rows, unheard: string[]): string {
  const prompt = firstPrompt(findStage(agent), copies.read(agent.skills.copy), run, rows, agent);
  return unheard.length > 0 ? `${prompt}\n\n${agentText("messages/unheard", valuesOfUnheard(unheard))}` : prompt;
}

const storeReviewers = (runs: RunStore, agentId: string, { reviewers }: Rows) =>
  runs.changeAgent(agentId, (current) => {
    current.reviewers = reviewers.map(({ row, ...reviewer }) => ({ ...reviewer, row: { ...row } }));
  });

// Returns before the agent runs: Paseo can take longer for that than the client part may wait for its call. `retake`
// is called instead of noting a failure when Paseo takes this id no more, because of an earlier try.
export function createAgent(parts: Parts, run: StoredRun, agent: StoredAgent, rows: Rows, retake?: Retake): void {
  const { server, runs, start } = parts;
  const { paseo } = server;
  const { id, stage, ticket, unheard = [] } = agent;
  // Nothing is stored any more once the plugin stops, and its next start would begin a second one.
  if (!findAgent(runs.get(run.workspaceId), id)) return;
  const create = async () =>
    paseo.workspaces.ref(run.workspaceId).agents.create({
      agentId: id,
      // Paseo goes on creating it when the plugin is reloaded, and the next try then gets the same agent.
      idempotencyKey: id,
      title: nameOf(agent).slice(0, TITLE_LENGTH),
      // Paseo would open a tab for it on every device.
      background: true,
      labels: {
        [RUN_LABEL]: run.workspaceId,
        "deliverer/stage": stage,
        ...(ticket && { "deliverer/ticket": ticket.reference }),
      },
      config: { provider: providerAndModel(rows.agent), ...agentSettings(rows.agent) },
      prompt: promptFor(parts, run, agent, rows, unheard),
      clientMessageId: ownId("first prompt", id),
    });
  starting.add(id);
  if (stage === "review") storeReviewers(runs, id, rows);
  const created = create().finally(() => starting.delete(id));
  const noted = created.then(
    // Also when the hook that tells of it came during a reload.
    () => noteCreated(runs, id),
    (error: unknown) => {
      const detail = reasonOf(error);
      if (detail === SHUTTING_DOWN) return;
      // The agent of the earlier try can have turned up since.
      const isThere = findAgent(runs.get(run.workspaceId), id)?.created;
      if (retake?.ifRefused.some((code) => code === detail) && !isThere) return retake.underNewId();
      const noteFailure = () =>
        runs.changeAgent(id, (failed) => {
          // The call can also fail, for example time out, after the agent has started.
          if (!failed.created) failed.startFaults = [{ title: "Its start failed", detail, inSettings: false }];
        });
      if (detail !== ASKED_OTHERWISE) return noteFailure();
      // Paseo can still be creating the agent of the earlier try, whose prompt has the reviewers of that time.
      runs.changeAgent(id, (current) => {
        current.reviewers = agent.reviewers;
      });
      if (retake) start.later(TURNS_UP_WITHIN_MS, `note how agent ${id} started`, async () => noteFailure());
      else noteFailure();
    },
  );
  noted.catch((error: unknown) => console.error(`Could not note how agent ${id} started:`, error));
}

const noteCreated = (runs: RunStore, agentId: string) =>
  runs.changeAnyAgent(agentId, (created) => {
    created.created = true;
    delete created.startFaults;
  });

// Archives an agent whose id was given up, if Paseo has it by now.
async function archiveGivenUp({ paseo }: PluginServerContext, runs: RunStore, agentId: string): Promise<void> {
  const run = runs.all().find(({ givenUp }) => givenUp?.includes(agentId));
  if (!run) return;
  try {
    const agent = paseo.agents.ref(agentId);
    if (!(await agent.refresh())) return;
    await agent.archive();
    runs.change(run.workspaceId, (current) => {
      current.givenUp = current.givenUp?.filter((id) => id !== agentId);
    });
  } catch (error) {
    console.error(`Could not archive agent ${agentId}:`, error);
  }
}

// Paseo's call returns only once the agent's first turn has begun, which can take much longer.
export function noteCreatedAgents(server: PluginServerContext, runs: RunStore): void {
  server.addHook("agent.create.after", async ({ agent }) => {
    noteCreated(runs, agent.id);
    await archiveGivenUp(server, runs, agent.id);
  });
}

export interface Starting {
  // Starts an agent that Paseo doesn't have yet, with today's settings.
  startAgain(workspaceId: string, agentId: string): void;
  // Puts another agent in the place of one that Paseo has and that never got its first prompt. It also gets what was
  // written to that one, if anything was.
  startAnew(workspaceId: string, agentId: string, unheard: string[]): void;
  // Gives an agent its first prompt once more, in the same chat, with what it hasn't read since. Rejects if that doesn't
  // arrive.
  promptAgain(agentId: string, unheard: string[]): Promise<void>;
}

// Agents whose start was cut off when the plugin or Paseo stopped are started by themselves.
export function startAgentsAgain(parts: Parts, messages: Messages): Starting {
  const { server, runs, settings, clear, start } = parts;

  async function startAgain(workspaceId: string, agentId: string, ifRefused: RefusedId[]): Promise<void> {
    if (starting.has(agentId)) return;
    const found = await server.paseo.agents.ref(agentId).refresh();
    const run = runs.get(workspaceId);
    const agent = findAgent(run, agentId);
    if (!agent || agent.created || agent.dismissed || run?.stopped) return;
    // It never got its first prompt, and Paseo cannot give that again.
    if (found) return startUnderNewId(workspaceId, agentId);
    await startStored(workspaceId, agentId, {
      ifRefused,
      underNewId: () => startAnew(workspaceId, agentId, []),
    });
  }

  async function startUnderNewId(workspaceId: string, agentId: string, heard: string[] = []): Promise<void> {
    let id: string | undefined;
    runs.changeAgent(agentId, (agent, run) => {
      const { stage, skills, ticket, replaces, withAnswers, corrected, unheard = [], dismissed, startedAt } = agent;
      // The one that took its place names it.
      if (dismissed) return;
      const all = [...unheard, ...heard];
      const fresh: StoredAgent = {
        ...newAgent(stage, skills, ticket),
        // Without a start, the earlier one is from before the update. What starts from now on counts.
        ...(startedAt !== undefined && { startedAt }),
        ...(replaces !== undefined && { replaces }),
        ...(withAnswers && { withAnswers }),
        ...(corrected && { corrected }),
        ...(all.length > 0 && { unheard: all }),
      };
      ({ id } = fresh);
      run.agents[run.agents.indexOf(agent)] = fresh;
      run.givenUp = [...(run.givenUp ?? []), agentId];
    });
    if (id === undefined) return;
    void archiveGivenUp(server, runs, agentId);
    await startStored(workspaceId, id).catch(noteFailure(id));
  }

  async function promptAgain(agentId: string, unheard: string[]): Promise<void> {
    const stored = await settings.read();
    const run = runs.findByAgent(agentId);
    const agent = findAgent(run, agentId);
    if (!run || !agent) return;
    const rows = rowsFor(stored, agent.stage);
    if (!rows) throw new Error("The settings of this stage cannot be read");
    if (agent.stage === "review") storeReviewers(runs, agentId, rows);
    await messages.send(agentId, promptFor(parts, run, agent, rows, unheard), { kind: "first prompt" });
    runs.changeAgent(agentId, (current) => {
      delete current.promptLost;
    });
  }

  async function startStored(workspaceId: string, agentId: string, retake?: Retake): Promise<void> {
    // Its first prompt names the branches that this leaves, and it works where the agent before it did.
    if (findAgent(runs.get(workspaceId), agentId)?.replaces) await clear(workspaceId);
    const stored = await settings.read();
    const { stage } = findAgent(runs.get(workspaceId), agentId) ?? {};
    if (!stage) return;
    const rows = rowsFor(stored, stage);
    const faults = await findRowFaults(server.paseo, stored, stage);
    const run = runs.get(workspaceId);
    const agent = findAgent(run, agentId);
    if (!run || !agent || agent.dismissed || run.stopped) return;
    if (rows && faults.length === 0) return createAgent(parts, run, agent, rows, retake);
    runs.changeAgent(agentId, (current) => {
      current.startFaults = faults;
    });
  }

  const logFailure = (agentId: string) => (error: unknown) => console.error(`Could not start agent ${agentId}:`, error);

  // The run would stand still otherwise, with nothing to see.
  const noteFailure = (agentId: string) => (error: unknown) => {
    logFailure(agentId)(error);
    runs.changeAgent(agentId, (agent) => {
      if (agent.created || agent.dismissed) return;
      agent.startFaults = [{ title: "Its start failed", detail: reasonOf(error), inSettings: false }];
    });
  };

  function startAnew(workspaceId: string, agentId: string, unheard: string[]): void {
    startUnderNewId(workspaceId, agentId, unheard).catch(noteFailure(agentId)).catch(logFailure(agentId));
  }

  const startOne = (
    workspaceId: string,
    agentId: string,
    ifRefused: RefusedId[] = [OUTCOME_UNKNOWN, ASKED_OTHERWISE],
  ) => {
    startAgain(workspaceId, agentId, ifRefused).catch(noteFailure(agentId)).catch(logFailure(agentId));
  };

  const cutOffStarts = runs
    .all()
    .flatMap(({ workspaceId, agents: stageAgents }) =>
      stageAgents
        .filter(({ created, startFaults, dismissed }) => !created && !startFaults && !dismissed)
        .map(({ id }) => ({ id, workspaceId })),
    );
  void start.caughtUp.then(() => {
    // Those that turned up while the plugin was away.
    for (const id of runs.all().flatMap(({ givenUp = [] }) => givenUp)) void archiveGivenUp(server, runs, id);
    // After a mere reload of the plugin, Paseo is still creating what it was asked for otherwise, and a new id would bring
    // a second agent.
    for (const { id, workspaceId } of cutOffStarts) startOne(workspaceId, id, [OUTCOME_UNKNOWN]);
  });
  return { startAgain: startOne, startAnew, promptAgain };
}
