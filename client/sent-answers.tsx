import { type PluginClientContext, type PluginTimelineItemProps, useRpc } from "@getpaseo/plugin/client";
import { Markdown, Modal } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { z } from "zod";
import {
  type Answer,
  answerText,
  changeAnswerRpc,
  isAnswered,
  type Question,
  readSentHeading,
} from "../shared/questions";
import { AnswerFields } from "./answer-fields";
import { Button, type Look, useStyles } from "./look";
import { reasonOf } from "./use-answers";
import { useRun } from "./use-run";

const KIND = "sent-answers";
const VERSION = 1;
const schema = z.object({ number: z.number(), text: z.string() });

export function summarizeSentAnswers(client: PluginClientContext): void {
  client.addTimelineTransformer({
    id: KIND,
    query: { itemType: "user_message" },
    transform({ item: { text } }) {
      const number = readSentHeading(text);
      if (number === null) return undefined;
      return { items: [{ type: "plugin", kind: KIND, version: VERSION, data: { number, text } }] };
    },
  });
  client.addTimelineRenderer({ kind: KIND, version: VERSION, schema, Component: SentAnswers });
}

// The questions and answers come from the run, because an answer can have changed since the message.
function SentAnswers({ item, agentId, workspaceId, ...look }: PluginTimelineItemProps<z.infer<typeof schema>>) {
  const styles = useStyles(look);
  const { number, text } = item.data;
  const { run, error } = useRun(workspaceId ?? "");
  const agent = run?.stages.flatMap(({ agents }) => agents).find(({ id }) => id === agentId);
  const round = agent?.sentRounds.find((sent) => sent.number === number);
  const title = `Answers to round ${number}`;
  return (
    <View style={{ ...styles.card, padding: 12, gap: 12 }}>
      <Text style={styles.detail}>{title}</Text>
      {round ? (
        <View role="list" aria-label={title} style={{ gap: 12 }}>
          {round.questions.map((question, index) => {
            const answer = round.answers[index];
            return (
              <View key={index} role="listitem" style={{ gap: 4 }}>
                <Text style={styles.title}>
                  {index + 1}. {question.title}
                </Text>
                {answer && isAnswered(answer) ? (
                  <SentAnswer
                    look={look}
                    workspaceId={workspaceId}
                    target={{ agentId, roundId: round.id, question: index }}
                    question={question}
                    answer={answer}
                    canChange={!agent?.replaced && !agent?.setByHand}
                  />
                ) : (
                  <Text style={styles.muted}>not answered</Text>
                )}
              </View>
            );
          })}
        </View>
      ) : (
        // Not while the run is still loading, which takes only a moment.
        (run !== undefined || error !== null) && (
          <Text style={styles.text} selectable>
            {text}
          </Text>
        )
      )}
    </View>
  );
}

interface SentAnswerProps {
  look: Look;
  workspaceId: string | undefined;
  target: { agentId: string; roundId: string; question: number };
  question: Question;
  answer: Answer;
  canChange: boolean;
}

function SentAnswer({ look, workspaceId, target, question, answer, canChange }: SentAnswerProps) {
  const styles = useStyles(look);
  const change = useRpc(changeAnswerRpc);
  // The new answer, while the human works on it.
  const [draft, setDraft] = useState<Answer | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function edit(next: Answer | null) {
    setDraft(next);
    setProblem(null);
  }

  async function send(changed: Answer) {
    setSending(true);
    try {
      const { refused } = await change({ ...target, answer: changed });
      // What was typed since stays, as the next change.
      if (refused === null) setDraft((latest) => (latest === changed ? null : latest));
      setProblem(refused);
    } catch (error) {
      setProblem(reasonOf(error));
    }
    setSending(false);
  }

  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Text style={{ ...styles.text, flex: 1 }} selectable>
        {answerText(answer)}
      </Text>
      {canChange && (
        <Button look={look} label="Change" name={`Change: ${question.title}`} onPress={() => edit(answer)} />
      )}
      {/* Not in the chat itself: at its end, a chat follows whatever grows in it, and would push this out of sight. */}
      <Modal title={question.title} open={draft !== null} onOpenChange={(open) => !open && !sending && edit(null)}>
        {draft && (
          <Modal.Content>
            <Markdown workspace={workspaceId}>{question.body}</Markdown>
            <AnswerFields look={look} question={question} answer={draft} onChange={edit} />
            {problem !== null && (
              <Text accessibilityRole="alert" style={styles.danger}>
                {problem}
              </Text>
            )}
            <Button
              look={look}
              main
              label="Send change"
              disabled={sending || !isAnswered(draft) || answerText(draft) === answerText(answer)}
              onPress={() => void send(draft)}
            />
          </Modal.Content>
        )}
      </Modal>
    </View>
  );
}
