import type { PluginClientContext } from "@getpaseo/plugin/client";
import { addDeliverCommand } from "./client/deliver";
import { foldFirstPrompts } from "./client/first-prompt";
import { PingPanel } from "./client/ping";
import { RunTab } from "./client/run-tab";
import { summarizeSentAnswers } from "./client/sent-answers";
import { SettingsScreen } from "./client/settings";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "run",
    title: "Deliverer",
    icon: "Package",
    Component: (props) => <RunTab {...props} openSettings={() => client.openSettings("settings")} />,
  });
  client.addCommandCenterItem({
    id: "run",
    title: "Open Deliverer",
    icon: "Package",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "run" });
    },
  });
  addDeliverCommand(client);
  foldFirstPrompts(client);
  summarizeSentAnswers(client);
  client.addWorkspacePanel({ id: "ping", title: "Pings", icon: "Package", Component: PingPanel });
  client.addCommandCenterItem({
    id: "ping",
    title: "Open the pings",
    icon: "Package",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "ping" });
    },
  });
  client.addSettingsScreen({ id: "settings", title: "Settings", icon: "Settings", Component: SettingsScreen });
  return () => {};
}
