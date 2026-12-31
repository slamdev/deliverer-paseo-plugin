import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { reasonOf } from "../shared/reason-of";
import { type AgentView, continueRunRpc, type RunView, stopRunRpc } from "../shared/run";
import type { StageId } from "../shared/stages";
import { Header, type Look, useStyles } from "./look";
import { pressOnSpace } from "./press-on-space";
import { RetryDialog } from "./retry-dialog";
import { SetResult } from "./set-result";
import { describeStats } from "./stats-words";
import { STATES } from "./state-words";

// At the top of the run outline, with the run's controls behind "···".
export function RunHeader({ look, workspaceId, run }: { look: Look; workspaceId: string; run: RunView }) {
  const { colors, touch, text } = useStyles(look);
  const toast = useToast();
  const stopRun = useRpc(stopRunRpc);
  const continueRun = useRpc(continueRunRpc);
  const [isOpen, setIsOpen] = useState(false);
  const [toRetry, setToRetry] = useState<AgentView | null>(null);
  const [stageToSet, setStageToSet] = useState<StageId | null>(null);

  async function goOn(): Promise<void> {
    const { refused } = await continueRun({ workspaceId });
    if (refused !== null) toast.error(refused);
  }

  // One dialog at a time, also while the call of one that the human has closed is under way: it can come back.
  const isAsking = toRetry !== null || stageToSet !== null;
  const controls: {
    id?: string;
    label: string;
    icon: string;
    disabled?: boolean;
    act: () => void | Promise<unknown>;
  }[] = [];
  if (run.stopped || run.childAtUsageLimit || run.stages.some(({ state }) => state === "failed")) {
    controls.push({ label: "Continue", icon: "Play", act: goOn });
  }
  if (!run.stopped && !run.summary) {
    controls.push({ label: "Stop run", icon: STATES.stopped.icon, act: () => stopRun({ workspaceId }) });
  }
  for (const agent of run.stages.flatMap(({ agents }) => agents)) {
    if (!agent.retry) continue;
    controls.push({
      // Two tickets can have the same title.
      id: agent.id,
      label: `Retry ${agent.name}`,
      icon: "RotateCcw",
      disabled: isAsking,
      act: () => setToRetry(agent),
    });
  }

  const { settable } = run;
  if (settable) {
    controls.push({
      label: "Set result by hand",
      icon: "PencilLine",
      disabled: isAsking,
      act: () => setStageToSet(settable.stage),
    });
  }

  // Asks first or starts a call, which can fail.
  async function press(act: () => void | Promise<unknown>): Promise<void> {
    setIsOpen(false);
    try {
      await act();
    } catch (error) {
      toast.error(reasonOf(error));
    }
  }

  return (
    <>
      <Header look={look} title="Run" stats={run.stats && describeStats(run.stats)} detail={run.work}>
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
          style={{ maxHeight: "50%", borderBottomWidth: 1, borderColor: colors.border }}
        >
          <ScrollView contentContainerStyle={{ padding: 8 }}>
            {controls.map(({ id, label, icon, disabled = false, act }) => (
              <Pressable
                key={id ?? label}
                role="menuitem"
                disabled={disabled}
                onPress={() => void press(act)}
                {...(!disabled && pressOnSpace(() => void press(act)))}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  minHeight: touch,
                  paddingHorizontal: 8,
                  opacity: disabled ? 0.5 : 1,
                }}
              >
                <Icon name={icon} size={16} color={colors.foreground} />
                <Text style={{ ...text, flex: 1 }} numberOfLines={1}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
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
      {stageToSet && (
        <SetResult
          look={look}
          workspaceId={workspaceId}
          run={run}
          stage={stageToSet}
          onClose={() => setStageToSet(null)}
        />
      )}
    </>
  );
}
