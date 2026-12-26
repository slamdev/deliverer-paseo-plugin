import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type AgentView, retryRpc } from "../shared/run";
import { Button, type Look, useStyles, Work } from "./look";
import { reasonOf } from "./use-answers";

interface Props {
  look: Look;
  // As it was when the human asked for this, so that nothing they correct is changed under their hands.
  agent: AgentView;
  // Whether the run is stopped, and so continues with this.
  isStopped: boolean;
  onClose: () => void;
}

// Asks before a fresh agent takes the place of this one, and what it starts with.
export function RetryDialog({ look, agent, isStopped, onClose }: Props) {
  const styles = useStyles(look);
  const { colors, text, detail, title, field, danger } = styles;
  const retry = useRpc(retryRpc);
  const { questions = 0, answers = 0, references = [] } = agent.retry ?? {};
  const [withAnswers, setWithAnswers] = useState(answers > 0);
  const [values, setValues] = useState(references.map(({ value }) => value));
  const [isSending, setIsSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(): Promise<void> {
    setIsSending(true);
    setProblem(null);
    try {
      const corrections = references.map(({ id }, index) => ({ id, value: values[index] ?? "" }));
      const { refused } = await retry({ agentId: agent.id, withAnswers, corrections });
      if (refused === null) return onClose();
      setProblem(refused);
    } catch (error) {
      setProblem(reasonOf(error));
    }
    setIsSending(false);
  }

  const consequences = [
    "A fresh agent takes over and carries on from what is there. This conversation is not carried over. Its chat stays, marked “replaced”, and so does everything the agent has made.",
    ...(agent.children.length > 0 ? ["Its child agents are stopped, and their workspaces are cleared."] : []),
    ...(questions > 0 ? ["Its open questions are closed, with the answers that you have not sent."] : []),
    ...(isStopped ? ["This run is stopped. Retry also continues its other agents."] : []),
  ];

  return (
    <Modal title={`Retry ${agent.name}?`} open onOpenChange={(open) => !open && !isSending && onClose()}>
      <Modal.Content>
        {consequences.map((consequence) => (
          <Text key={consequence} style={text}>
            {consequence}
          </Text>
        ))}
        <View style={{ gap: 8 }}>
          <Text style={title}>It starts from</Text>
          {references.length === 0 && <Work look={look} work={agent.startedWith} />}
          {references.map(({ id, label }, index) => (
            <View key={id} style={{ gap: 4 }}>
              <Text style={detail}>{label}</Text>
              <TextInput
                accessibilityLabel={label}
                value={values[index]}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(value) => {
                  setValues(values.map((old, at) => (at === index ? value : old)));
                  setProblem(null);
                }}
                style={{ ...text, ...field, backgroundColor: colors.surface0 }}
              />
            </View>
          ))}
          {references.length > 0 && <Text style={detail}>A correction holds for all later stages too.</Text>}
        </View>
        {answers > 0 && (
          <Pressable
            role="checkbox"
            aria-label="Hand over my answers"
            aria-checked={withAnswers}
            onPress={() => setWithAnswers(!withAnswers)}
            style={{ ...field, flexDirection: "row", alignItems: "center", gap: 10 }}
          >
            <Icon
              name={withAnswers ? "SquareCheck" : "Square"}
              size={16}
              color={withAnswers ? colors.accent : colors.foregroundMuted}
            />
            <View style={{ flex: 1 }}>
              <Text style={text}>Hand over my answers</Text>
              <Text style={detail}>
                {answers === 1 ? "The one that you have sent" : `The ${answers} that you have sent`}
              </Text>
            </View>
          </Pressable>
        )}
        {problem !== null && (
          <Text accessibilityRole="alert" style={danger}>
            {problem}
          </Text>
        )}
        <Button look={look} main label="Retry" disabled={isSending} onPress={() => void send()} />
      </Modal.Content>
    </Modal>
  );
}
