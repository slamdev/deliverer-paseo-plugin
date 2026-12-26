// What the agents did, from their chats: waits for checks, refusals of the plugin's tools, reminders, continues, subagents of Claude's own, other repositories.
import { readdirSync, readFileSync } from "node:fs"; import path from "node:path"; import { OUT } from "./lib.mjs";
const dir = path.join(OUT, "logs");
for (const f of readdirSync(dir).filter((f) => !f.includes("inspect"))) {
  const { items } = JSON.parse(readFileSync(path.join(dir, f), "utf8")); const i = JSON.parse(readFileSync(path.join(dir, f.replace(".json", ".inspect.json")), "utf8"));
  console.log(`\n### ${f} ${i.Name} ${i.Model} mode=${i.Mode} parent=${i.ParentAgentId?.slice(0, 8)} $${i.LastUsage?.CostUsd?.toFixed(3)} created ${i.CreatedAt} updated ${i.UpdatedAt}`);
  const tools = {};
  for (const it of items) {
    const s = JSON.stringify(it);
    if (it.type === "tool_call") tools[it.name] = (tools[it.name] ?? 0) + 1;
    if (it.type === "user_message") console.log("  USER:", (it.text ?? "").slice(0, 110).replace(/\n/g, " "));
    if (it.type === "tool_call" && /checks|run watch|--watch|run_in_background|sleep \d/.test(s)) console.log("  WAIT:", JSON.stringify(it.detail?.command ?? it.detail ?? it.input).slice(0, 220), it.status);
    if (it.type === "tool_call" && it.status === "failed") console.log("  FAILED:", it.name, s.slice(0, 400));
    if (it.type === "tool_call" && /deliverer|create_agent|create_workspace|archive|ask/i.test(it.name)) console.log("  TOOL:", it.name, it.status, JSON.stringify(it.detail?.output ?? it.detail?.result ?? it.output ?? it.detail).slice(-260));
    for (const m of s.matchAll(/github\.com[/:]([\w-]+\/[\w-]+)/g)) if (!/slamdev\/deliverer-paseo-plugin-test/.test(m[1])) console.log("  OTHER REPO:", it.type, m[1]);
  }
  console.log("  tools:", JSON.stringify(tools));
}
