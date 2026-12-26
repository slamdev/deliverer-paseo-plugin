// PROTOTYPE, throwaway: how an agent's questions reach the human. Three variants, switched with the bar at the bottom
// of the "Questions prototype" panel:
//   A  In the chat:     the whole round is a form at the end of the chat, also in the agent's own tab.
//   B  One at a time:   a sheet under the chat, in place of the message box, that steps through the questions.
//   C  Question list:   the questions of all agents beside the chat, one line each, with one press to agree.
import {
  type PluginChatFooterItemProps,
  type PluginClientContext,
  type PluginTimelineItemProps,
  type PluginWorkspacePanelProps,
  type PluginWorkspaceRowBadgeItemProps,
  useAgent,
  useAgents,
  useRpc,
} from "@getpaseo/plugin/client";
import {
  AgentChat,
  Icon,
  Markdown,
  ScrollView,
  TextInput,
  useToast,
  WorkspaceRowBadge,
} from "@getpaseo/plugin/client/ui";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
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

type Look = Pick<PluginChatFooterItemProps, "theme" | "layout">;
type Variant = "A" | "B" | "C";
const NAMES: Record<Variant, string> = { A: "In the chat", B: "One at a time", C: "Question list" };
const NONE: Board = { open: null, past: [] };

let variant: Variant = "A";
const listeners = new Set<() => void>();
const useVariant = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => variant,
  );
function setVariant(next: Variant) {
  variant = next;
  for (const listener of listeners) listener();
}

const toBoard = (raw: unknown): Board => boardSchema.safeParse(raw).data ?? NONE;
const useBoard = (agentId: string) => toBoard(useAgent(agentId, (agent) => agent.metadata[ASK_KEY]));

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

function useStyles({ theme, layout }: Look) {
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

function Button({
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

// ---------- A: in the chat

function InChat({ look, agentId, round }: { look: Look; agentId: string; round: Round }) {
  const s = useStyles(look);
  const form = useRound(agentId, round);
  const all = round.questions.length;
  return (
    <View style={{ ...s.card, padding: look.layout.compact ? 12 : 16, gap: 20 }}>
      {round.questions.map((question, i) => (
        <View key={question.title} style={{ gap: 6 }}>
          <Text style={s.strong}>
            {i + 1}. {question.title}
          </Text>
          <Fields look={look} question={question} answer={form.answers[i]!} onChange={(a) => form.answer(i, a)} />
        </View>
      ))}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end" }}>
        {form.count < all ? (
          <Button look={look} label="Take the recommendation for the rest" onPress={form.recommendRest} />
        ) : null}
        <Button
          look={look}
          kind="main"
          label={sendLabel(form.count, all)}
          disabled={form.count === 0 || form.busy}
          onPress={form.send}
        />
      </View>
    </View>
  );
}

function Footer({ agentId, theme, layout }: PluginChatFooterItemProps) {
  const { open } = useBoard(agentId);
  const current = useVariant();
  const s = useStyles({ theme, layout });
  if (!open) return null;
  if (current !== "A") {
    return (
      <Text style={{ ...s.muted, marginTop: 8 }}>{open.questions.length} questions wait for you in Deliverer</Text>
    );
  }
  return (
    <View style={{ marginTop: 12 }}>
      <InChat key={open.id} look={{ theme, layout }} agentId={agentId} round={open} />
    </View>
  );
}

// ---------- B: one at a time

function Stepper({ look, agentId, round, onChat }: { look: Look; agentId: string; round: Round; onChat: () => void }) {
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

// ---------- C: question list

function ListRound({ look, agentId, round }: { look: Look; agentId: string; round: Round }) {
  const s = useStyles(look);
  const form = useRound(agentId, round);
  const [opened, setOpened] = useState<number | null>(null);
  const all = round.questions.length;
  return (
    <View style={s.card}>
      {round.questions.map((question, i) => {
        const answer = form.answers[i]!;
        const answered = isAnswered(answer);
        return (
          <View
            key={question.title}
            style={{ borderBottomWidth: 1, borderColor: s.colors.border, padding: 12, gap: 8 }}
          >
            <Pressable
              accessibilityRole="button"
              onPress={() => setOpened(opened === i ? null : i)}
              style={{ flexDirection: "row", gap: 8 }}
            >
              <View style={{ flex: 1 }}>
                <Text style={s.strong}>
                  {i + 1}. {question.title}
                </Text>
                <Text style={answered ? s.text : s.muted}>
                  {answered ? answerText(answer) : `Recommended: ${question.recommended}`}
                </Text>
              </View>
              <Icon name={opened === i ? "ChevronUp" : "ChevronDown"} size={16} color={s.colors.foregroundMuted} />
            </Pressable>
            {opened === i ? (
              <Fields look={look} question={question} answer={answer} onChange={(a) => form.answer(i, a)} />
            ) : answered ? null : (
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button
                  look={look}
                  label="Agree"
                  onPress={() => form.answer(i, { picks: [question.recommended], text: "" })}
                />
                <Button look={look} label="Read and choose" onPress={() => setOpened(i)} />
              </View>
            )}
          </View>
        );
      })}
      <View style={{ padding: 12, alignItems: "flex-end" }}>
        <Button
          look={look}
          kind="main"
          label={sendLabel(form.count, all)}
          disabled={form.count === 0 || form.busy}
          onPress={form.send}
        />
      </View>
    </View>
  );
}

function AgentQuestions({ look, agentId, onOpen }: { look: Look; agentId: string; onOpen: () => void }) {
  const s = useStyles(look);
  const { open, past } = useBoard(agentId);
  const title = useAgent(agentId, (agent) => agent.title);
  const prose = useWaitsInProse(agentId);
  if (!open && past.length === 0 && !prose) return null;
  return (
    <View style={{ gap: 8 }}>
      <Pressable accessibilityRole="button" onPress={onOpen}>
        <Text style={s.muted}>{title}</Text>
      </Pressable>
      {open ? <ListRound key={open.id} look={look} agentId={agentId} round={open} /> : null}
      {prose ? <Button look={look} label="Waits for a reply in the chat" onPress={onOpen} /> : null}
      {past.toReversed().map((round) => (
        <Answered key={round.id} look={look} agentId={agentId} round={round} />
      ))}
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

// ---------- the panel around it

// Stopped without a question and without a result: it can only have asked in the chat.
const useWaitsInProse = (agentId: string) =>
  useAgent(agentId, (agent) => agent.status === "idle" && !toBoard(agent.metadata[ASK_KEY]).open) === true;

function AgentTab({ look, id, on, onPress }: { look: Look; id: string; on: boolean; onPress: () => void }) {
  const s = useStyles(look);
  const title = useAgent(id, (agent) => agent.title);
  const child = useAgent(id, (agent) => agent.parentAgentId !== null);
  const status = useAgent(id, (agent) => agent.status);
  const { open } = useBoard(id);
  const prose = useWaitsInProse(id);
  const note = open ? `${open.questions.length}` : prose ? "reply" : status === "running" ? "…" : "";
  return (
    <Pressable
      accessibilityRole="tab"
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: s.touch + 4,
        paddingHorizontal: 12,
        borderBottomWidth: 2,
        borderColor: on ? s.colors.accent : "transparent",
      }}
    >
      {child ? <Icon name="CornerDownRight" size={14} color={s.colors.foregroundMuted} /> : null}
      <Text style={on ? s.text : { ...s.text, color: s.colors.foregroundMuted }}>{title}</Text>
      {note ? (
        <View style={{ borderRadius: 8, paddingHorizontal: 6, backgroundColor: s.colors.surface2 }}>
          <Text style={{ ...s.muted, color: s.colors.statusWarning }}>{note}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function Panel({ theme, layout, workspaceId }: PluginWorkspacePanelProps) {
  const look = { theme, layout };
  const s = useStyles(look);
  const current = useVariant();
  const agents = useAgents({ where: (agent) => agent.workspaceId === workspaceId, orderBy: ["createdAt", "asc"] });
  const [chosen, setChosen] = useState<string>();
  const [inChat, setInChat] = useState<string>();
  const [phoneChat, setPhoneChat] = useState(false);
  const agentId = chosen ?? agents[0]?.id ?? "";
  const { open } = useBoard(agentId);
  const prose = useWaitsInProse(agentId);
  if (!agentId) return <Text style={s.text}>No agents</Text>;

  const stepping = current === "B" && open !== null && inChat !== open.id;
  const chat: ReactNode = (
    <View style={{ flex: 1 }}>
      {prose && current !== "C" ? (
        <Text style={{ ...s.muted, padding: 8, textAlign: "center", color: s.colors.statusWarning }}>
          Stopped without a form. It waits for a reply in the chat.
        </Text>
      ) : null}
      <View style={{ flex: 1 }}>
        <AgentChat
          key={agentId}
          agentId={agentId}
          composer={stepping ? false : { controls: "none", placeholder: open ? "Or reply in the chat" : "Message" }}
        />
      </View>
      {stepping ? (
        <Stepper key={open.id} look={look} agentId={agentId} round={open} onChat={() => setInChat(open.id)} />
      ) : null}
      {current === "B" && open && !stepping ? (
        <View style={{ padding: 8 }}>
          <Button look={look} label="Back to the questions" onPress={() => setInChat(undefined)} />
        </View>
      ) : null}
    </View>
  );
  const list = (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 20 }}>
      {agents.map(({ id }) => (
        <AgentQuestions
          key={id}
          look={look}
          agentId={id}
          onOpen={() => {
            setChosen(id);
            setPhoneChat(true);
          }}
        />
      ))}
    </ScrollView>
  );

  return (
    <View style={{ flex: 1, backgroundColor: s.colors.surface0 }}>
      <View style={{ borderBottomWidth: 1, borderColor: s.colors.border }}>
        <ScrollView horizontal style={{ flexGrow: 0 }}>
          {agents.map(({ id }) => (
            <AgentTab key={id} look={look} id={id} on={id === agentId} onPress={() => setChosen(id)} />
          ))}
        </ScrollView>
      </View>
      {current === "C" && layout.compact ? (
        <>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <Button
              look={look}
              kind={phoneChat ? "quiet" : "main"}
              label="Questions"
              onPress={() => setPhoneChat(false)}
            />
            <Button look={look} kind={phoneChat ? "main" : "quiet"} label="Chat" onPress={() => setPhoneChat(true)} />
          </View>
          {phoneChat ? chat : list}
        </>
      ) : current === "C" ? (
        <View style={{ flex: 1, flexDirection: "row" }}>
          {chat}
          <View style={{ width: 420, borderLeftWidth: 1, borderColor: s.colors.border }}>{list}</View>
        </View>
      ) : (
        chat
      )}
      <View
        style={{
          flexDirection: "row",
          justifyContent: "center",
          gap: 6,
          padding: 6,
          backgroundColor: s.colors.foreground,
        }}
      >
        {(["A", "B", "C"] as const).map((key) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={`Variant ${key}`}
            onPress={() => setVariant(key)}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 6,
              backgroundColor: key === current ? s.colors.surface0 : "transparent",
            }}
          >
            <Text style={{ fontSize: 12, color: key === current ? s.colors.foreground : s.colors.surface0 }}>
              {key} {NAMES[key]}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Badge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const groups = useAgents({
    where: (agent) => agent.workspaceId === workspaceId,
    groupBy: (agent) => String(toBoard(agent.metadata[ASK_KEY]).open?.questions.length ?? 0),
  });
  const count = groups.reduce((sum, { key, items }) => sum + Number(key) * items.length, 0);
  if (count === 0) return null;
  return <WorkspaceRowBadge icon="MessageCircleQuestion" label={`${count} questions`} tone="warning" />;
}

export function contributePrototypeAsk(client: PluginClientContext) {
  client.addWorkspacePanel({ id: "questions", title: "Questions prototype", icon: "MessageCircle", Component: Panel });
  client.addCommandCenterItem({
    id: "questions",
    title: "Open Questions prototype",
    icon: "MessageCircle",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "questions" });
    },
  });
  client.addChatFooterItem({ id: "questions", Component: Footer });
  client.addWorkspaceRowBadgeItem({ id: "questions", title: "Questions", icon: "MessageCircle", Component: Badge });
  client.addTimelineTransformer({
    id: "answers",
    query: { itemType: "user_message" },
    transform({ item }) {
      // The fake agent's script stands where a stage's long first prompt will be.
      if (item.text.includes("deliverer_ask {")) return { items: [] };
      if (!item.text.startsWith(ANSWERS_START)) return undefined;
      const number = Number(/\d+/.exec(item.text)?.[0]);
      return { items: [{ type: "plugin", kind: "answers", version: 1, data: { number, text: item.text } }] };
    },
  });
  client.addTimelineRenderer({ kind: "answers", version: 1, schema: rowSchema, Component: AnsweredRow });
}
