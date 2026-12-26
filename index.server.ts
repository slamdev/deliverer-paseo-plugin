import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createPings, createPingTool } from "./server/ping";
import { contributePrototypeAsk } from "./server/prototype-ask";
import { contributePrototypeRun } from "./server/prototype-run";
import { listPingsRpc } from "./shared/ping";

export default function contribute(server: PluginServerContext) {
  const pings = createPings();
  const pingTool = createPingTool(pings);
  server.handle(listPingsRpc, ({ workspaceId }) => ({ pings: pings.list(workspaceId) }));
  server.addHook("agent.open.before", async ({ request }) => {
    if (request.labels["deliverer/ping"] !== "true") return;
    return { ...request, tools: [...request.tools, pingTool] };
  });
  contributePrototypeAsk(server);
  contributePrototypeRun(server);
  return () => {};
}
