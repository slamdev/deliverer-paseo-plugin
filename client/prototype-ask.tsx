// PROTOTYPE, throwaway: the question sheet chosen in the ticket about questions. The other variants are on the branch
// prototype/asking-questions.
import {
  type PluginChatFooterItemProps,
  type PluginClientContext,
  type PluginTimelineItemProps,
  useAgent,
  useRpc,
} from "@getpaseo/plugin/client";
import { Icon, Markdown, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";
import {
  ANSWERS_START,
  answerText,
  ASK_KEY,
  boardSchema,
  changeRpc,
  draftRpc,
  isAnswered,
  sendRpc,
  type Answer,
  type Board,
  type Question,
  type Round,
} from "../shared/prototype-ask";

export type Look = Pick<PluginChatFooterItemProps, "theme" | "layout">;
const NONE: Board = { open: null, past: [] };

const toBoard = (raw: unknown): Board => boardSchema.safeParse(raw).data ?? NONE;
export const useBoard = (agentId: string) => toBoard(useAgent(agentId, (agent) => agent.metadata[ASK_KEY]));

// Answers are kept with the agent as they are given, so they are there on another device too.
function useRound(agentId: string, round: Round) {
  const saveDraft = useRpc(draftRpc);
  const sendAnswers = useRpc(sendRpc);
  const toast = useToast();
  const [mine, setMine] = useState<{ id: string; answers: Answer[] }>();
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const answers = mine?.id === round.id ? mine.answers : round.answers;
  const save = (next: Answer[]) => {
    setMine({ id: round.id, answers: next });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void saveDraft({ agentId, roundId: round.id, answers: next }), 500);
  };
  return {
    answers,
    busy,
    count: answers.filter(isAnswered).length,
    answer: (index: number, answer: Answer) => save(answers.map((old, i) => (i === index ? answer : old))),
    recommendRest: () =>
      save(answers.map((old, i) => (isAnswered(old) ? old : { picks: [round.questions[i]!.recommended], text: "" }))),
    async send() {
      clearTimeout(timer.current);
      setBusy(true);
      try {
        await sendAnswers({ agentId, roundId: round.id, answers });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
      setBusy(false);
    },
  };
}

export function useStyles({ theme, layout }: Look) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const sm = fontSize?.sm ?? 12;
  const touch = layout.compact ? 44 : 32;
  return {
    colors,
    touch,
    text: { color: colors.foreground, fontSize: base, lineHeight: base * 1.45 },
    strong: { color: colors.foreground, fontSize: base, fontWeight: "600", lineHeight: base * 1.45 },
    muted: { color: colors.foregroundMuted, fontSize: sm, lineHeight: sm * 1.45 },
    card: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, backgroundColor: colors.surface1 },
  } as const;
}

export function Button({
  look,
  label,
  onPress,
  disabled,
  kind = "quiet",
}: {
  look: Look;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: "main" | "quiet";
}) {
  const s = useStyles(look);
  const main = kind === "main";
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: s.touch,
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 14,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: main ? s.colors.accent : s.colors.border,
        backgroundColor: main ? s.colors.accent : "transparent",
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ ...s.text, color: main ? s.colors.accentForeground : s.colors.foreground }}>{label}</Text>
    </Pressable>
  );
}

const optionsOf = (question: Question) =>
  question.options?.length ? question.options : [{ label: question.recommended, detail: undefined }];

function Fields({
  look,
  question,
  answer,
  onChange,
  body = true,
}: {
  look: Look;
  question: Question;
  answer: Answer;
  onChange: (answer: Answer) => void;
  body?: boolean;
}) {
  const s = useStyles(look);
  const options = optionsOf(question);
  const matches = options.some(({ label }) => label === question.recommended);
  const pick = (label: string) => {
    const had = answer.picks.includes(label);
    const others = question.multiple ? answer.picks.filter((old) => old !== label) : [];
    onChange({ ...answer, picks: had ? others : [...others, label] });
  };
  return (
    <View style={{ gap: 10 }}>
      {body ? <Markdown>{question.body}</Markdown> : null}
      <View style={{ gap: 6 }}>
        {options.map(({ label, detail }) => {
          const on = answer.picks.includes(label);
          const recommended = label === question.recommended;
          return (
            <Pressable
              key={label}
              accessibilityRole={question.multiple ? "checkbox" : "radio"}
              aria-checked={on}
              onPress={() => pick(label)}
              style={{
                flexDirection: "row",
                gap: 10,
                minHeight: s.touch,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: on ? s.colors.accent : s.colors.border,
                backgroundColor: on ? s.colors.surface2 : s.colors.surface0,
              }}
            >
              <View style={{ paddingTop: 2 }}>
                <Icon
                  name={question.multiple ? (on ? "SquareCheck" : "Square") : on ? "CircleDot" : "Circle"}
                  size={16}
                  color={on ? s.colors.accent : s.colors.foregroundMuted}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.text}>
                  {label}
                  {recommended ? <Text style={{ ...s.muted, color: s.colors.accent }}> Recommended</Text> : null}
                </Text>
                {detail ? <Text style={s.muted}>{detail}</Text> : null}
                {recommended && question.why ? <Text style={s.muted}>Why: {question.why}</Text> : null}
              </View>
            </Pressable>
          );
        })}
        {matches ? null : <Text style={s.muted}>Recommended: {question.recommended}</Text>}
      </View>
      <TextInput
        accessibilityLabel={`Own words: ${question.title}`}
        placeholder={answer.picks.length > 0 ? "Add a remark" : "Or answer in your own words"}
        placeholderTextColor={s.colors.foregroundMuted}
        value={answer.text}
        multiline
        onChangeText={(text) => onChange({ ...answer, text })}
        style={{
          ...s.text,
          minHeight: s.touch,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: s.colors.border,
          backgroundColor: s.colors.surface0,
        }}
      />
    </View>
  );
}

const sendLabel = (count: number, all: number) => (count === all ? "Send answers" : `Send ${count} of ${all}`);

// ---------- B: one at a time

export function Stepper({
  look,
  agentId,
  round,
  onChat,
}: {
  look: Look;
  agentId: string;
  round: Round;
  onChat: () => void;
}) {
  const s = useStyles(look);
  const form = useRound(agentId, round);
  const [at, setAt] = useState(0);
  const all = round.questions.length;
  const question = round.questions[at];
  return (
    <View
      style={{
        borderTopWidth: 1,
        borderColor: s.colors.border,
        backgroundColor: s.colors.surface1,
        maxHeight: look.layout.compact ? "75%" : "60%",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 8 }}>
        {round.questions.map((q, i) => (
          <Pressable
            key={q.title}
            accessibilityRole="tab"
            accessibilityLabel={`Question ${i + 1}: ${q.title}`}
            onPress={() => setAt(i)}
            style={{
              width: s.touch,
              height: s.touch,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 8,
              borderWidth: 1,
              borderColor: i === at ? s.colors.accent : "transparent",
              backgroundColor: isAnswered(form.answers[i]) ? s.colors.surface2 : "transparent",
            }}
          >
            {isAnswered(form.answers[i]) ? (
              <Icon name="Check" size={16} color={s.colors.accent} />
            ) : (
              <Text style={s.text}>{i + 1}</Text>
            )}
          </Pressable>
        ))}
        <View style={{ flex: 1 }} />
        <Button look={look} label={look.layout.compact ? "Chat" : "Reply in the chat"} onPress={onChat} />
      </View>
      <ScrollView
        style={{ flexShrink: 1 }}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12, gap: 6 }}
      >
        {question ? (
          <>
            <Text style={s.strong}>
              {at + 1} of {all}: {question.title}
            </Text>
            <Fields look={look} question={question} answer={form.answers[at]!} onChange={(a) => form.answer(at, a)} />
          </>
        ) : (
          round.questions.map((q, i) => (
            <Text key={q.title} style={s.text}>
              {i + 1}. {q.title}: <Text style={s.muted}>{answerText(form.answers[i]!) || "not answered"}</Text>
            </Text>
          ))
        )}
      </ScrollView>
      <View style={{ flexDirection: "row", gap: 8, padding: 8, justifyContent: "flex-end" }}>
        {at > 0 ? <Button look={look} label="Back" onPress={() => setAt(at - 1)} /> : null}
        {!question && form.count < all ? (
          <Button look={look} label="Agree with the rest" onPress={form.recommendRest} />
        ) : null}
        {question ? (
          <Button look={look} kind="main" label={at === all - 1 ? "Review" : "Next"} onPress={() => setAt(at + 1)} />
        ) : (
          <Button
            look={look}
            kind="main"
            label={sendLabel(form.count, all)}
            disabled={form.count === 0 || form.busy}
            onPress={form.send}
          />
        )}
      </View>
    </View>
  );
}

// ---------- shared: what stays after answering

function Answered({ look, agentId, round }: { look: Look; agentId: string; round: Round }) {
  const s = useStyles(look);
  const change = useRpc(changeRpc);
  const [editing, setEditing] = useState<number | null>(null);
  const [answer, setAnswer] = useState<Answer>({ picks: [], text: "" });
  return (
    <View style={{ ...s.card, padding: 12, gap: 10 }}>
      <Text style={s.muted}>Round {round.number}, answered</Text>
      {round.questions.map((question, i) => (
        <View key={question.title} style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={s.muted}>
                {i + 1}. {question.title}
              </Text>
              <Text style={s.text}>{answerText(round.answers[i]!) || "Not answered"}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Change ${question.title}`}
              onPress={() => {
                setAnswer(round.answers[i]!);
                setEditing(editing === i ? null : i);
              }}
              style={{ minHeight: s.touch, justifyContent: "center" }}
            >
              <Text style={s.muted}>{editing === i ? "Cancel" : "Change"}</Text>
            </Pressable>
          </View>
          {editing === i ? (
            <>
              <Fields look={look} question={question} answer={answer} onChange={setAnswer} />
              <View style={{ alignItems: "flex-end" }}>
                <Button
                  look={look}
                  kind="main"
                  label="Send change"
                  disabled={!isAnswered(answer)}
                  onPress={() => {
                    setEditing(null);
                    void change({ agentId, roundId: round.id, index: i, answer });
                  }}
                />
              </View>
            </>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const rowSchema = z.object({ number: z.number(), text: z.string() });

// The answers reach the agent as a message. This draws that message as the answered questions.
function AnsweredRow({ agentId, item, theme, layout }: PluginTimelineItemProps<z.output<typeof rowSchema>>) {
  const { past } = useBoard(agentId);
  const s = useStyles({ theme, layout });
  const round = past.find(({ number }) => number === item.data.number);
  if (!round || item.data.text.includes("(changed)")) return <Text style={s.text}>{item.data.text}</Text>;
  return <Answered look={{ theme, layout }} agentId={agentId} round={round} />;
}

export function contributePrototypeAsk(client: PluginClientContext) {
  client.addTimelineTransformer({
    id: "answers",
    query: { itemType: "user_message" },
    transform({ item }) {
      if (!item.text.startsWith(ANSWERS_START)) return undefined;
      const number = Number(/\d+/.exec(item.text)?.[0]);
      return { items: [{ type: "plugin", kind: "answers", version: 1, data: { number, text: item.text } }] };
    },
  });
  client.addTimelineRenderer({ kind: "answers", version: 1, schema: rowSchema, Component: AnsweredRow });
}
