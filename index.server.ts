import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createPings } from "./server/ping";
import { listPingsRpc } from "./shared/ping";

export default function contribute(server: PluginServerContext) {
  const pings = createPings();
  server.handle(listPingsRpc, ({ workspaceId }) => ({ pings: pings.list(workspaceId) }));
  return () => {};
}
