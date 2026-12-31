import { Icon, Markdown, ScrollView } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Pressable, type ScrollView as NativeScrollView, Text, View } from "react-native";
import { answerText, isAnswered, type RoundView } from "../shared/questions";
import { AnswerFields } from "./answer-fields";
import { Button, type Look, useStyles } from "./look";
import { pressOnSpace } from "./press-on-space";
import { useAnswers } from "./use-answers";

interface Props {
  look: Look;
  workspaceId: string;
  agentId: string;
  round: RoundView;
  // What last went wrong. Kept by the parent, because the sheet is gone while a round that was sent may still come back.
  problem: string | null;
  onProblem: (problem: string | null) => void;
  // Away while the human writes in the chat, and later back at the same question.
  hidden: boolean;
  // How much is left free below it for the on-screen keyboard. If any, the sheet gets all the room above that.
  liftedBy: number;
  // Also while the keyboard covers nothing of it.
  keyboardOpen: boolean;
  onChat: () => void;
}

export function QuestionSheet(props: Props) {
  const { look, workspaceId, agentId, round, problem, onProblem, hidden, liftedBy, keyboardOpen, onChat } = props;
  const lifted = liftedBy > 0;
  const styles = useStyles(look);
  const { colors, touch } = styles;
  const { questions } = round;
  const { answers, sending, answer, agreeWithTheRest, send } = useAnswers(agentId, round, onProblem);
  const given = answers.filter(isAnswered).length;
  // The review comes after the last question.
  const review = questions.length;
  const [at, setAt] = useState(() => {
    const next = answers.findIndex((saved) => !isAnswered(saved));
    return next === -1 ? review : next;
  });
  const question = questions[at];
  const current = answers[at];
  const scrollView = useRef<NativeScrollView>(null);

  function step(index: number, label: string, done: boolean) {
    const selected = index === at;
    const open = () => setAt(index);
    return (
      <Pressable
        key={index}
        role="tab"
        aria-label={label}
        aria-selected={selected}
        onPress={open}
        {...pressOnSpace(open)}
        style={{
          minWidth: touch,
          height: touch,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 8,
          borderWidth: 1,
          borderColor: selected ? colors.accent : "transparent",
          backgroundColor: done ? colors.surface2 : "transparent",
        }}
      >
        {index === review ? (
          <Icon name="ListChecks" size={16} color={colors.foreground} />
        ) : done ? (
          <Icon name="Check" size={16} color={colors.accent} />
        ) : (
          <Text style={styles.text}>{index + 1}</Text>
        )}
      </Pressable>
    );
  }

  return (
    <View
      style={{
        display: hidden ? "none" : "flex",
        // Not `flex: 1`, with which it doesn't shrink below its content on a phone, and the buttons end up under a tall
        // keyboard.
        ...(lifted ? { flexGrow: 1, flexShrink: 1 } : { maxHeight: look.layout.compact ? "75%" : "60%" }),
        borderTopWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 8 }}>
        <View role="tablist" style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          {questions.map(({ title }, index) => {
            const saved = answers[index];
            return step(index, `Question ${index + 1}: ${title}`, saved !== undefined && isAnswered(saved));
          })}
          {step(review, "Review", false)}
        </View>
        <Button look={look} label="Chat" onPress={onChat} />
      </View>
      {/* Its own for each step, so that the next question begins at its top. */}
      <ScrollView
        key={at}
        ref={scrollView}
        keyboardShouldPersistTaps={keyboardOpen ? "handled" : undefined}
        style={{ flexShrink: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}
      >
        {question && current ? (
          <>
            <Text style={styles.title}>
              {at + 1} of {questions.length}: {question.title}
            </Text>
            <Markdown workspace={workspaceId}>{question.body}</Markdown>
            <AnswerFields
              look={look}
              question={question}
              answer={current}
              onChange={(changed) => answer(at, changed)}
              place={{ scrollView, liftedBy }}
            />
          </>
        ) : (
          <View role="list" aria-label="Your answers" style={{ gap: 8 }}>
            {questions.map(({ title }, index) => {
              const saved = answers[index];
              return (
                <View key={index} role="listitem">
                  <Text style={styles.text}>
                    {index + 1}. {title}:{" "}
                    <Text style={styles.muted}>{(saved && answerText(saved)) || "not answered"}</Text>
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
      {problem !== null && (
        <Text accessibilityRole="alert" style={{ ...styles.danger, paddingHorizontal: 16 }} selectable>
          {problem}
        </Text>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8, padding: 8 }}>
        {at > 0 && <Button look={look} label="Back" onPress={() => setAt(at - 1)} />}
        {at === review && given < review && (
          <Button look={look} label="Agree with the rest" onPress={agreeWithTheRest} />
        )}
        {at === review ? (
          <Button
            look={look}
            main
            label={given === review ? "Send answers" : `Send ${given} of ${review}`}
            disabled={given === 0 || sending}
            onPress={() => void send()}
          />
        ) : (
          <Button look={look} main label={at === review - 1 ? "Review" : "Next"} onPress={() => setAt(at + 1)} />
        )}
      </View>
    </View>
  );
}
