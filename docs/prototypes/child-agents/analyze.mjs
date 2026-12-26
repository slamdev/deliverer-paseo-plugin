// PROTOTYPE, throwaway. Prints the agent tree of a run and what each Claude did, from its transcripts.
// Usage: node analyze.mjs <instance folder in .paseo-dev> <stage agent id>
import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
const [state, root] = process.argv.slice(2);
const dev = path.resolve(import.meta.dirname, "../../../dev/paseo.ts");
const cli = (...a) =>
  JSON.parse(
    execFileSync("node", [dev, "--instance", path.basename(state), "cli", ...a, "--json"], { encoding: "utf8" }),
  );
const agents = cli("ls", "-a");
const sessions = globSync(path.join(state, "home/.claude/projects/**/*.jsonl")).map((f) => {
  const rows = readFileSync(f, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  return { f, rows, text: JSON.stringify(rows.slice(0, 8)) };
});
const parent = (a) => a.labels["paseo.parent-agent-id"];
const stored = new Map(
  globSync(path.join(state, "paseo/agents/**/*.json")).map((f) => [path.basename(f, ".json"), readFileSync(f, "utf8")]),
);
function show(a, depth) {
  const pad = "  ".repeat(depth);
  console.log(
    `${pad}${a.name} | ${a.provider} | ${a.status} | ${a.workspaceId} | ${path.basename(a.cwd)} | ${a.createdAt.slice(11, 19)}-${a.updatedAt.slice(11, 19)}`,
  );
  const s = sessions.find((s) => stored.get(a.id)?.includes(path.basename(s.f, ".jsonl")));
  if (s) {
    const tally = {};
    for (const r of s.rows)
      for (const c of Array.isArray(r.message?.content) ? r.message.content : []) {
        if (c.type !== "tool_use") continue;
        tally[c.name] = (tally[c.name] ?? 0) + 1;
        if (
          /create_workspace|archive_workspace|archive_agent/.test(c.name) ||
          ["Agent", "Task", "Workflow", "Skill"].includes(c.name)
        )
          console.log(`${pad}  > ${c.name} ${JSON.stringify(c.input).slice(0, 300)}`);
        if (/create_agent/.test(c.name))
          console.log(
            `${pad}  > create_agent ${c.input.title} ws=${c.input.workspaceId ?? "-"} settings=${JSON.stringify(c.input.settings ?? null)} subscribe=${c.input.subscribe}`,
          );
      }
    console.log(`${pad}  tools: ${JSON.stringify(tally)}`);
  }
  for (const c of agents.filter((x) => parent(x) === a.id).sort((x, y) => x.createdAt.localeCompare(y.createdAt)))
    show(c, depth + 1);
}
show(
  agents.find((a) => a.id === root),
  0,
);
