import type { PluginClientContext } from "@getpaseo/plugin/client";
import { contributePrototypeRun } from "./client/prototype-run";
import { PingPanel } from "./client/ping";
import { contributePrototypeAsk } from "./client/prototype-ask";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({ id: "ping", title: "Pings", icon: "Package", Component: PingPanel });
  client.addCommandCenterItem({
    id: "ping",
    title: "Open pings",
    icon: "Package",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "ping" });
    },
  });
  contributePrototypeAsk(client);
  contributePrototypeRun(client);
  return () => {};
}
