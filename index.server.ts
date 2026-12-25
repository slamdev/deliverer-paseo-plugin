import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createPings, createPingTool } from "./server/ping";
import { record, reportTool, skillTool } from "./server/stage";
import { listPingsRpc } from "./shared/ping";

export default function contribute(server: PluginServerContext) {
  const pings = createPings();
  const pingTool = createPingTool(pings);
  server.handle(listPingsRpc, ({ workspaceId }) => ({ pings: pings.list(workspaceId) }));
  server.addHook("agent.open.before", async ({ request }) => {
    const delivery = request.labels["deliverer/delivery"];
    if (delivery) {
      const tools = delivery === "tool" ? [skillTool, reportTool] : [reportTool];
      return { ...request, tools: [...request.tools, ...tools] };
    }
    if (request.labels["deliverer/ping"] !== "true") return;
    return { ...request, tools: [...request.tools, pingTool] };
  });
  server.addHook("agent.turn.after", async ({ agent }) => record({ event: "turn-end", agent: agent.id }));
  return () => {};
}
