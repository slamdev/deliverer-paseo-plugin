import { useRpc } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type AgentView, continueRunRpc, type RunView, stopRunRpc } from "../shared/run";
import { Header, type Look, useStyles } from "./look";
import { RetryDialog } from "./retry-dialog";
import { STATES } from "./state-words";

// At the top of the run outline, with the run's controls behind "···".
export function RunHeader({ look, workspaceId, run }: { look: Look; workspaceId: string; run: RunView }) {
  const { colors, touch, text } = useStyles(look);
  const toast = useToast();
  const stopRun = useRpc(stopRunRpc);
  const continueRun = useRpc(continueRunRpc);
  const [isOpen, setIsOpen] = useState(false);
  const [toRetry, setToRetry] = useState<AgentView | null>(null);

  const controls: { label: string; icon: string; act: () => Promise<unknown> | void }[] = [];
  if (run.stopped || run.stages.some(({ state }) => state === "failed")) {
    controls.push({ label: "Continue", icon: "Play", act: () => continueRun({ workspaceId }) });
  }
  if (!run.stopped && !run.summary) {
    controls.push({ label: "Stop run", icon: STATES.stopped.icon, act: () => stopRun({ workspaceId }) });
  }
  for (const agent of run.stages.flatMap(({ agents }) => agents)) {
    if (agent.retry) controls.push({ label: `Retry ${agent.name}`, icon: "RotateCcw", act: () => setToRetry(agent) });
  }

  return (
    <>
      <Header look={look} title="Run" detail={run.work}>
        {controls.length > 0 && (
          <Pressable
            role="button"
            aria-label="Run controls"
            aria-expanded={isOpen}
            onPress={() => setIsOpen(!isOpen)}
            style={{ width: touch, height: touch, alignItems: "center", justifyContent: "center" }}
          >
            <Icon name="Ellipsis" size={18} color={colors.foreground} />
          </Pressable>
        )}
      </Header>
      {isOpen && controls.length > 0 && (
        <View
          role="menu"
          aria-label="Run controls"
          style={{ padding: 8, borderBottomWidth: 1, borderColor: colors.border }}
        >
          {controls.map(({ label, icon, act }) => (
            <Pressable
              key={label}
              role="menuitem"
              onPress={() => {
                setIsOpen(false);
                act()?.catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)));
              }}
              style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: touch, paddingHorizontal: 8 }}
            >
              <Icon name={icon} size={16} color={colors.foreground} />
              <Text style={{ ...text, flex: 1 }} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {toRetry && (
        <RetryDialog
          look={look}
          agent={toRetry}
          isStopped={run.stopped !== undefined}
          onClose={() => setToRetry(null)}
        />
      )}
    </>
  );
}
