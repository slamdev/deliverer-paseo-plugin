import { useRpc } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { reasonOf } from "../shared/reason-of";
import { startRunRpc } from "../shared/run";
import { begin, forgetStart, type Start } from "./deliver";
import { Button, type Look, Page, Reasons, useStyles, Work } from "./look";

interface Props {
  look: Look;
  workspaceId: string;
  start: Start;
  openSettings: () => void;
  openRun: (workspaceId: string) => void;
}

export function RefusedStart({ look, workspaceId, start, openSettings, openRun }: Props) {
  const startRun = useRpc(startRunRpc);
  const { work, reasons } = start;
  return (
    <Page look={look} title="The run did not start">
      <Work look={look} work={work} />
      <Reasons look={look} reasons={reasons ?? []} openSettings={openSettings} openRun={openRun} />
      <Button look={look} label="Start again" main onPress={() => begin(startRun, workspaceId, work)} />
    </Page>
  );
}

// Above the run that the workspace has already.
export function HasRunNotice({ look, workspaceId, work }: { look: Look; workspaceId: string; work: string }) {
  const { band, text, muted } = useStyles(look);
  const toast = useToast();
  const copy = () =>
    copyText(work).then(
      () => toast.show("Copied"),
      (error: unknown) => toast.error(reasonOf(error)),
    );
  return (
    <View
      style={{
        gap: 8,
        ...band,
        paddingVertical: 12,
      }}
    >
      <Text style={text}>
        This workspace already has a run. New work needs a new workspace with the isolation “New worktree”.
      </Text>
      <Text style={muted} numberOfLines={3}>
        {work}
      </Text>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button look={look} label="Copy" onPress={() => void copy()} />
        <Button look={look} label="Dismiss" onPress={() => forgetStart(workspaceId)} />
      </View>
    </View>
  );
}
