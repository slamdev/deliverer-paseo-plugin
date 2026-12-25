import type { PluginClientContext } from "@getpaseo/plugin/client";
import { PingPanel } from "./client/ping";
import { contributePrototypeAsk } from "./client/prototype-ask";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({ id: "ping", title: "Deliverer", icon: "Package", Component: PingPanel });
  client.addCommandCenterItem({
    id: "ping",
    title: "Open Deliverer",
    icon: "Package",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "ping" });
    },
  });
  contributePrototypeAsk(client);
  return () => {};
}
