import { useRpc } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { startRunRpc } from "../shared/run";
import { type Route, ROUTE_NAMES } from "../shared/stages";
import { begin, forgetStart, type Start, USAGE } from "./deliver";
import { Button, type Look, Page, Reasons, useStyles, Work } from "./look";

const ROUTE_DETAILS: Record<Route, string> = {
  simple: "One conversation settles it, then spec, tickets and implementation.",
  complex: "Many unknowns: it is charted as a map first, and worked ticket by ticket.",
};

interface Props {
  look: Look;
  workspaceId: string;
  start: Start;
  openSettings: () => void;
  openRun: (workspaceId: string) => void;
}

export function RefusedStart({ look, workspaceId, start, openSettings, openRun }: Props) {
  const styles = useStyles(look);
  const startRun = useRpc(startRunRpc);
  const { route, work, reasons } = start;
  if (route === null) {
    return (
      <Page look={look} title="Which way should this go?">
        <Work look={look} work={work} />
        <Text style={styles.muted}>Next time, name it: {USAGE}</Text>
        {(Object.keys(ROUTE_NAMES) as Route[]).map((name) => (
          <View key={name} style={{ gap: 4 }}>
            <Button
              look={look}
              label={`Start as ${ROUTE_NAMES[name]}`}
              onPress={() => begin(startRun, workspaceId, name, work)}
            />
            <Text style={styles.detail}>{ROUTE_DETAILS[name]}</Text>
          </View>
        ))}
      </Page>
    );
  }
  return (
    <Page look={look} title="The run did not start">
      <Work look={look} work={work} />
      <Reasons look={look} reasons={reasons ?? []} openSettings={openSettings} openRun={openRun} />
      <Button look={look} label="Start again" main onPress={() => begin(startRun, workspaceId, route, work)} />
    </Page>
  );
}

// Above the run that the workspace has already.
export function HasRunNotice({ look, workspaceId, work }: { look: Look; workspaceId: string; work: string }) {
  const { colors, padding, text, muted } = useStyles(look);
  const toast = useToast();
  const copy = () =>
    copyText(work).then(
      () => toast.show("Copied"),
      (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
    );
  return (
    <View
      style={{
        gap: 8,
        paddingHorizontal: padding,
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Text style={text}>This workspace already has a run. New work needs a new workspace.</Text>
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
