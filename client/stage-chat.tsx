import { AgentChat, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import type { AgentView } from "../shared/run";
import { Button, type Look } from "./look";
import { QuestionSheet } from "./question-sheet";
import { useKeyboardCover } from "./use-keyboard-cover";

interface Props {
  look: Look;
  workspaceId: string;
  agent: AgentView;
}

// An agent's chat. While it has an open question round, the question sheet takes the place of the message box.
export function StageChat({ look, workspaceId, agent: { id, name, round } }: Props) {
  // The round that the human left for the message box. The next one opens the sheet again.
  const [left, setLeft] = useState<string>();
  const [problem, setProblem] = useState<{ roundId: string; text: string }>();
  const toast = useToast();
  const isGone = useRef(false);
  useEffect(() => () => void (isGone.current = true), []);
  const inChat = round === null || round.id === left;
  const { covered, keyboardOpen, ...place } = useKeyboardCover();
  // Paseo lifts the message box by itself.
  const liftedBy = inChat ? 0 : covered;

  function note(roundId: string, text: string | null): void {
    setProblem(text === null ? undefined : { roundId, text });
    // The human looks at another chat by now, which can have questions of its own.
    if (text !== null && isGone.current) toast.error(`${name}: ${text}`);
  }

  return (
    <View {...place} style={{ flex: 1, paddingBottom: liftedBy }}>
      {/* Hidden and not removed, so that the human's place in it stays. */}
      <View style={{ flex: 1, display: liftedBy > 0 ? "none" : "flex" }}>
        {/* Only Paseo's full message box takes attachments. What else comes with it is accepted: the model and mode controls,
            and Paseo's slash commands, also those that archive the agent, such as /clear. */}
        <AgentChat agentId={id} composer={inChat && { controls: "all", placeholder: `Message ${name}` }} />
      </View>
      {round && inChat && (
        <View style={{ padding: 8 }}>
          <Button look={look} label="Back to the questions" onPress={() => setLeft(undefined)} />
        </View>
      )}
      {round && (
        <QuestionSheet
          key={round.id}
          look={look}
          workspaceId={workspaceId}
          agentId={id}
          round={round}
          problem={problem?.roundId === round.id ? problem.text : null}
          onProblem={(text) => note(round.id, text)}
          hidden={inChat}
          liftedBy={liftedBy}
          keyboardOpen={keyboardOpen}
          onChat={() => setLeft(round.id)}
        />
      )}
    </View>
  );
}
