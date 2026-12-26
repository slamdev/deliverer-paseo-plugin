import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createPings, createPingTool } from "./server/ping";
import { skills } from "./server/skills";
import { listPingsRpc } from "./shared/ping";

export default function contribute(server: PluginServerContext) {
  console.log("SHIPPED", skills.grilling.length, skills.wayfinder.length, skills.wayfinder.slice(0, 40), "DIR", typeof __dirname, process.cwd());
  const pings = createPings();
  const pingTool = createPingTool(pings);
  server.handle(listPingsRpc, ({ workspaceId }) => ({ pings: pings.list(workspaceId) }));
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.labels["deliverer/ping"] !== "true") return;
    return { ...request, tools: [...request.tools, pingTool] };
  });
  return () => {};
}
