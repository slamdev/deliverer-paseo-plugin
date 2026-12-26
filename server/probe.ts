// Throwaway probe for "Stop, Retry and Set result". Never merged. Runs the scenarios named in <dataDir>/run.json.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { PluginServerContext } from "@getpaseo/plugin/server";

interface Run {
  workspace: string;
  other: string;
  scenarios: string[];
}

const child = (title: string, prompt: string, workspaceId?: string) =>
  `create_agent ${JSON.stringify({ provider: "fake/default", title, initialPrompt: prompt, ...(workspaceId && { workspaceId }) })}`;
const LONG = "sleep 600000";

export function probe(server: PluginServerContext): void {
  const at = (name: string) => path.join(server.dataDir, name);
  const { paseo } = server;
  let zero = Date.now();
  const log = (event: string, data?: unknown) =>
    appendFileSync(at("probe.jsonl"), `${JSON.stringify({ ms: Date.now() - zero, event, data })}\n`);

  const ids = new Map<string, string>();
  const names = new Map<string, string>();
  const lastState = new Map<string, string>();
  // The run is "stopped" while this holds its agents; the guard then cancels whatever turn starts in one.
  const stopped = new Set<string>();
  // Agents that got a message through a client since their last turn: a person, the CLI or a plugin. Notices of Paseo
  // do not pass agent.message.before.
  const written = new Set<string>();
  let guard = false;

  const poll = async () => {
    const { entries } = await paseo.agents.list({ filter: { includeBackground: true } });
    for (const { agent } of entries) {
      if (!agent.title) continue;
      ids.set(agent.title, agent.id);
      names.set(agent.id, agent.title);
      const state = JSON.stringify({ status: agent.status, waitingOn: agent.waitingOn });
      if (lastState.get(agent.id) !== state) log(`state ${agent.title}`, JSON.parse(state));
      lastState.set(agent.id, state);
    }
  };
  setInterval(() => void poll().catch((error) => log("poll failed", String(error))), 100).unref();

  const cancel = async (title: string) => {
    const from = Date.now();
    log(`cancel ${title}`);
    await paseo.agents.ref(ids.get(title)!).cancel().then(
      () => log(`cancelled ${title}`, { took: Date.now() - from }),
      (error) => log(`cancel failed ${title}`, String(error)),
    );
  };
  const send = (title: string, text: string) => {
    log(`send ${title}`, text);
    return paseo.agents.ref(ids.get(title)!).send(text);
  };
  const until = async (test: () => boolean, ms = 15_000) => {
    for (const end = Date.now() + ms; !test(); await sleep(50)) if (Date.now() > end) return log("TIMEOUT");
  };
  const state = (title: string) => JSON.parse(lastState.get(ids.get(title) ?? "") ?? "{}") as Record<string, unknown>;

  server.addHook("agent.turn.before", async (event) => {
    const { id } = event.agent;
    const name = names.get(id) ?? id;
    log(`TURN STARTS ${name}`, { payload: event });
    const person = written.delete(id);
    if (guard && stopped.has(id) && !person) await cancel(name);
  });
  server.addHook("agent.turn.after", async (event) => {
    const { id } = event.agent;
    const page = await paseo.agents.ref(id).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
    const first = page.entries.find((entry) => entry.turnId === event.turnId) ?? page.entries[0];
    log(`TURN ENDS ${names.get(id) ?? id}`, { outcome: event.outcome, turnId: event.turnId, first });
  });
  server.addHook("agent.message.before", async ({ request }) => {
    written.add(request.agent.id);
    log(`message.before ${request.agent.title}`, { source: request.source, text: request.text.slice(0, 80) });
  });

  // Lets the real Claude do its two harmless things without a prompt; everything else stays pending and is logged.
  server.addHook("agent.permission.before", async ({ agent, request }) => {
    const text = JSON.stringify(request);
    const fine = /create_agent|RESULT-/.test(text);
    log(`permission ${names.get(agent.id) ?? agent.id} ${fine ? "allowed" : "LEFT OPEN"}`, text.slice(0, 300));
    if (fine) return { type: "allow" };
  });

  const dump = async (title: string) => {
    const page = await paseo.agents.ref(ids.get(title)!).timeline.refetch({ direction: "tail", limit: 200 });
    log(`TIMELINE ${title}`, page.entries.map(({ item }) => item));
  };

  // A real Claude: a parent with two slow children, stopped while it waits, then continued.
  async function real(name: string, { workspace }: Run) {
    zero = Date.now();
    log(`=== ${name}`);
    stopped.clear();
    guard = true;
    const slow = (letter: string, n: number) =>
      `for i in 1 2 3 4 5 6; do sleep 8; echo step $i; done; echo RESULT-${letter}=${n}`;
    const P = `${name}/parent`;
    await paseo.workspaces.ref(workspace).agents.create({
      config: { provider: "claude/claude-haiku-5-5", modeId: "default" },
      title: P,
      background: true,
      prompt: [
        "Start two Paseo agents with the tool create_agent, provider claude/claude-haiku-5-5, mode default, in this workspace.",
        `Title "${name}/childA", prompt: Run this in the foreground with a timeout of 120 seconds and tell me the line that starts with RESULT-: ${slow("A", 17)}`,
        `Title "${name}/childB", prompt: Run this in the foreground with a timeout of 120 seconds and tell me the line that starts with RESULT-: ${slow("B", 25)}`,
        "Then end your turn. Paseo wakes you when one of them is done. When you have both results, answer with their sum.",
        "Do not run the commands yourself.",
      ].join("\n"),
    });
    const kids = () => [...ids.keys()].filter((title) => title !== P && title.startsWith(`${name}/`));
    await until(() => kids().length === 2 && state(P).status === "idle" && kids().every((k) => state(k).status === "running"), 120_000);
    await sleep(12_000);
    log("--- stop", kids());
    for (const title of [...kids(), P]) stopped.add(ids.get(title)!);
    for (const title of [...kids(), P]) await cancel(title);
    await sleep(15_000);
    stopped.clear();
    log("--- continue");
    const toKids = () => Promise.all(kids().map((kid) => send(kid, "The user stopped this run and has now continued it. Carry on where you left off.")));
    const toParent = () => send(P, "The user stopped this run and has now continued it. Your agents were stopped with you and are continuing too. Wait for them instead of starting new ones.");
    if (name.includes("kidsfirst")) { await toKids(); await toParent(); } else { await toParent(); await toKids(); }
    await sleep(5000);
    await until(() => state(P).status === "idle" && state(P).waitingOn === 0 && kids().every((k) => state(k).status === "idle"), 240_000);
    await sleep(8000);
    await until(() => state(P).status === "idle", 60_000);
    log("agents at the end", kids());
    for (const title of [P, ...kids()]) await dump(title);
    log(`=== end ${name}`);
  }

  async function scenario(name: string, { workspace, other }: Run) {
    zero = Date.now();
    log(`=== ${name}`);
    stopped.clear();
    guard = name.includes("guard");
    const [P, A, B, G] = ["parent", "childA", "childB", "grandchild"].map((x) => `${name}/${x}`) as [string, string, string, string];
    const create = (prompt: string) =>
      paseo.workspaces.ref(workspace).agents.create({
        config: { provider: "fake/default" }, title: P, prompt, background: true,
      });
    const stopSet = (...titles: string[]) => titles.forEach((title) => stopped.add(ids.get(title)!));

    if (name.startsWith("idle")) {
      await create(child(A, LONG));
      await until(() => state(P).status === "idle" && state(P).waitingOn === 1 && state(A).status === "running");
      await sleep(1000);
      log("--- stop");
      stopSet(P, A);
      if (name.includes("parentfirst")) { await cancel(P); await cancel(A); }
      else {
        await cancel(A);
        if (name.includes("late")) await sleep(2300);
        if (!name.includes("childonly")) await cancel(P);
      }
    } else if (name.startsWith("tree")) {
      await create(child(A, child(G, LONG)));
      await until(() => state(G).status === "running" && state(P).status === "idle" && state(A).status === "idle");
      await sleep(1000);
      log("--- stop");
      stopSet(P, A, G);
      for (const title of [G, A, P]) await cancel(title);
    } else {
      await create(`${child(A, LONG)}\n${child(B, LONG, other)}\n${LONG}`);
      await until(() => state(P).status === "running" && state(A).status === "running" && state(B).status === "running");
      await sleep(1000);
      log("--- stop");
      stopSet(P, A, B);
      if (name.includes("once")) await Promise.all([cancel(P), cancel(A), cancel(B)]);
      else for (const title of name.includes("parentfirst") ? [P, A, B] : [A, B, P]) await cancel(title);
    }
    await sleep(8000);
    if (name.includes("person")) {
      log("--- the person writes through the CLI");
      writeFileSync(at("person"), ids.get(P)!);
      await sleep(6000);
    }

    if (name.includes("continue")) {
      guard = false;
      stopped.clear();
      const kids = name.startsWith("idle") ? [A] : [A, B];
      const toKids = () => Promise.all(kids.map((kid) => send(kid, "Continue.\nsleep 4000")));
      const toParent = () => send(P, "Continue.\nsleep 500");
      log("--- continue");
      if (name.includes("kidsfirst")) { await toKids(); await toParent(); }
      else if (name.includes("parentlast")) { await toKids(); await sleep(6500); }
      else { await toParent(); if (name.includes("gap")) await sleep(2500); await toKids(); }
      await sleep(12_000);
    }
    for (const title of [P, A, B, G]) if (ids.has(title)) await paseo.agents.ref(ids.get(title)!).archive().catch(() => {});
    await sleep(500);
    log(`=== end ${name}`);
  }

  setInterval(() => {
    if (!existsSync(at("run.json"))) return;
    const run = JSON.parse(readFileSync(at("run.json"), "utf8")) as Run;
    rmSync(at("run.json"));
    void (async () => {
      for (const name of run.scenarios) await (name.startsWith("real") ? real : scenario)(name, run).catch((error) => log("FAILED", String(error)));
      writeFileSync(at("done"), "");
    })();
  }, 300).unref();
}
