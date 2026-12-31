import { type PluginClientContext, useComposer } from "@getpaseo/plugin/client";
import { Action } from "@getpaseo/plugin/client/ui";
import { addDeliverCommand, followCaught } from "./client/deliver";
import { foldFirstPrompts } from "./client/first-prompt";
import { followRuns, openRun } from "./client/follow-runs";
import { RunTab } from "./client/run-tab";
import { summarizeSentAnswers } from "./client/sent-answers";
import { SettingsScreen } from "./client/settings";
import { shareRuns } from "./client/use-run";

function DeliverButton() {
  const composer = useComposer();
  if (composer.context !== "new-workspace") return null;
  return (
    <Action
      title="Deliver"
      icon="Package"
      onPress={async () => {
        if (!/^\s*\/deliver(\s|$)/.test(composer.prompt)) composer.setPrompt(`/deliver ${composer.prompt}`);
        await composer.focus();
      }}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  shareRuns(client);
  client.addWorkspacePanel({
    id: "run",
    title: "Deliverer",
    icon: "Package",
    Component: (props) => (
      <RunTab
        {...props}
        openSettings={() => client.openSettings("settings")}
        openRun={(workspaceId) => openRun(client, props.navigation, workspaceId)}
      />
    ),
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
  followCaught(client);
  client.addComposerItem({ id: "deliver", Component: DeliverButton });
  followRuns(client);
  foldFirstPrompts(client);
  summarizeSentAnswers(client);
  client.addSettingsScreen({ id: "settings", title: "Settings", icon: "Settings", Component: SettingsScreen });
  return () => {};
}
