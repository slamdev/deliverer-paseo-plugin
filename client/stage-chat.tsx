import { AgentChat } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { View } from "react-native";
import type { AgentView } from "../shared/run";
import { Button, type Look } from "./look";
import { QuestionSheet } from "./question-sheet";

interface Props {
  look: Look;
  workspaceId: string;
  name: string;
  agent: AgentView;
}

// An agent's chat. While it has an open question round, the question sheet takes the place of the message box.
export function StageChat({ look, workspaceId, name, agent: { id, round } }: Props) {
  // The round that the human left for the message box. The next one opens the sheet again.
  const [left, setLeft] = useState<string>();
  const [problem, setProblem] = useState<{ roundId: string; text: string }>();
  const inChat = round === null || round.id === left;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        <AgentChat agentId={id} composer={inChat && { controls: "none", placeholder: `Message ${name}` }} />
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
          onProblem={(text) => setProblem(text === null ? undefined : { roundId: round.id, text })}
          hidden={inChat}
          onChat={() => setLeft(round.id)}
        />
      )}
    </View>
  );
}
