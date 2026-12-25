// Runs the stop scenarios against this worktree's throwaway Paseo, which needs `up --with fake` and the probe plugin.
// Usage: node docs/research/stop-agent/probe.ts <workspace> <other workspace> <way> …
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const dev = path.resolve(import.meta.dirname, "../../../dev/paseo.ts");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const [workspace, otherWorkspace, ...ways] = process.argv.slice(2) as [string, string, ...string[]];

async function cli(...args: string[]): Promise<string> {
  const { stdout } = await run(process.execPath, [dev, "cli", ...args]).catch((error) => error as { stdout: string });
  return stdout;
}

async function start(title: string, prompt: string, target = workspace): Promise<string> {
  const args = ["--provider", "fake", "--workspace", target, "--label", "probe=true", "--title", title, "--json"];
  return (JSON.parse(await cli("run", "--no-wait", ...args, prompt)) as { agentId: string }).agentId;
}

const said = (log: string) =>
  (JSON.parse(log) as { items: { type: string; text?: string }[] }).items
    .filter(({ type }) => type === "assistant_message")
    .map(({ text }) => text?.trim())
    .join("\n");

// Has a fresh agent call one tool, and returns what the tool said.
async function ask(tool: string, input: unknown): Promise<unknown> {
  const args = ["--provider", "fake", "--workspace", workspace, "--label", "probe=true", "--title", tool, "--json"];
  const { agentId } = JSON.parse(await cli("run", ...args, `${tool} ${JSON.stringify(input)}`)) as { agentId: string };
  const text = said(await cli("logs", agentId, "--json"));
  try {
    return JSON.parse((JSON.parse(text) as { text: string }[])[0]!.text);
  } catch {
    return text;
  }
}

const print = (name: string, value: unknown) => console.log(`\n## ${name}\n${JSON.stringify(value, null, 1)}`);

async function single(how: string): Promise<void> {
  const agentId = await start(`single ${how}`, 'say begun\nprobe_slow {"ms":15000}\nsay not reached');
  await sleep(3000);
  await ask("probe_queue", { agentId, text: "say from the queue" });
  const stop = await ask("probe_stop", { agentId, how });
  await sleep(4000);
  const later = await ask("probe_look", { agentId });
  await cli("send", agentId, "say continued by the human");
  await sleep(3000);
  print(`${how}: tool call running, one message queued`, {
    stop,
    later,
    afterHumanSend: await ask("probe_look", { agentId }),
  });
}

async function hang(how: string): Promise<void> {
  const agentId = await start(`hang ${how}`, "say begun\nhang 60000\nsay not reached");
  await sleep(3000);
  const stop = await ask("probe_stop", { agentId, how });
  await cli("send", agentId, "say continued by the human");
  await sleep(3000);
  print(`${how}: the agent ignores the cancel`, { stop, afterHumanSend: await ask("probe_look", { agentId }) });
}

async function asking(how: string): Promise<void> {
  const agentId = await start(`asking ${how}`, "say begun\nask\nsay not reached");
  await sleep(3000);
  const waiting = await ask("probe_look", { agentId });
  const stop = await ask("probe_stop", { agentId, how });
  print(`${how}: waiting for a permission answer`, { waiting, stop });
}

async function idle(how: string): Promise<void> {
  const agentId = await start(`idle ${how}`, "say done");
  await sleep(3000);
  print(`${how}: no turn running`, { stop: await ask("probe_stop", { agentId, how }) });
}

async function childOf(parent: string): Promise<string> {
  const { groups } = /"agentId":"(?<id>[^"]+)"/.exec(said(await cli("logs", parent, "--json"))) ?? {};
  return groups!.id!;
}

async function family(how: string, order: "parent" | "child", target: string, childMs: number): Promise<void> {
  const child = {
    title: `child ${how}`,
    provider: "fake/default",
    initialPrompt: `wait ${childMs}`,
    workspaceId: target,
  };
  const parent = await start(`parent ${how}`, `create_agent ${JSON.stringify(child)}\nwait 60000`);
  await sleep(4000);
  const childId = await childOf(parent);
  const [first, second] = order === "parent" ? [parent, childId] : [childId, parent];
  const result: Record<string, unknown> = { stopFirst: await ask("probe_stop", { agentId: first, how }) };
  await sleep(1000);
  result.otherOne = await ask("probe_look", { agentId: second });
  if (childMs < 60000) await sleep(childMs);
  else result.stopSecond = await ask("probe_stop", { agentId: second, how });
  await sleep(4000);
  result.parentAtTheEnd = await ask("probe_look", { agentId: parent });
  const where = target === workspace ? "same workspace" : "other workspace";
  const what = childMs < 60000 ? "parent stopped, child left to finish" : `${order} stopped first`;
  print(`${how}: ${what}, child in ${where}`, result);
}

await Promise.all(
  ways.flatMap((how) => {
    if (how === "events") return [];
    if (!how.startsWith("deep:")) return [single(how)];
    const way = how.slice("deep:".length);
    return [
      hang(way),
      asking(way),
      idle(way),
      family(way, "parent", workspace, 60000),
      family(way, "child", workspace, 60000),
      family(way, "parent", otherWorkspace, 60000),
      family(way, "parent", workspace, 12000),
    ];
  }),
);
if (ways.includes("events")) print("hooks", await ask("probe_events", {}));
