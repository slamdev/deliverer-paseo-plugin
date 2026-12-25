import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AskFooter, AskPanel, AskRow } from "./client/ask";
import { PingPanel } from "./client/ping";
import { askSchema } from "./shared/ask";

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
  client.addWorkspacePanel({ id: "ask", title: "Ask probe", icon: "MessageCircle", Component: AskPanel });
  client.addCommandCenterItem({
    id: "ask",
    title: "Open Ask probe",
    icon: "MessageCircle",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "ask" });
    },
  });
  client.addChatFooterItem({ id: "ask", Component: AskFooter });
  client.addTimelineRenderer({ kind: "ask", version: 1, schema: askSchema, Component: AskRow });
  return () => {};
}
