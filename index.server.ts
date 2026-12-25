import type { PluginServerContext } from "@getpaseo/plugin/server";
import { contributeAsk } from "./server/ask";
import { createPings, createPingTool } from "./server/ping";
import { listPingsRpc } from "./shared/ping";

export default function contribute(server: PluginServerContext) {
  const pings = createPings();
  const pingTool = createPingTool(pings);
  server.handle(listPingsRpc, ({ workspaceId }) => ({ pings: pings.list(workspaceId) }));
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.labels["deliverer/ping"] !== "true") return;
    return { ...request, tools: [...request.tools, pingTool] };
  });
  contributeAsk(server);
  return () => {};
}
