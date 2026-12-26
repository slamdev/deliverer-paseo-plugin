// PROTOTYPE, throwaway: the Run tab. Three layouts, switched with the bar at the bottom of the Deliverer tab:
//   A  Stages on top:     the run as a row of stages, the stage's agents as sub-tabs, the chat below.
//   B  Outline:           the whole run as a list beside the chat; on a phone the list and the chat take turns.
//   C  What needs you:    one line and the chat; the line opens a list sorted by who waits for the human.
import {
  type PluginButtonRegistration,
  type PluginClientContext,
  type PluginTimelineItemProps,
  type PluginWorkspacePanelProps,
  type PluginWorkspaceRowBadgeItemProps,
  useAgents,
  useRpc,
  useWorkspace,
} from "@getpaseo/plugin/client";
import {
  AgentChat,
  copyText,
  Icon,
  Markdown,
  Modal,
  ScrollView,
  useToast,
  WorkspaceRowBadge,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";
import { ASK_KEY, boardSchema } from "../shared/prototype-ask";
import {
  PROMPT_START,
  RUN_KEY,
  runSchema,
  startRpc,
  type Refusal,
  type Route,
  type Run,
} from "../shared/prototype-run";
import { Button, Stepper, useBoard, useStyles, type Look } from "./prototype-ask";

type Variant = "A" | "B" | "C";
const NAMES: Record<Variant, string> = { A: "Stages on top", B: "Outline", C: "What needs you" };

// ---------- what only this client knows: the layout shown, and a start that is no run yet

interface Start {
  route: Route | null;
  work: string;
  state: "starting" | "refused" | "exists";
  refused: Refusal[];
}
let variant: Variant = "B";
let starts: Record<string, Start | undefined> = {};
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const setStart = (workspaceId: string, start: Start | undefined) => {
  starts = { ...starts, [workspaceId]: start };
  changed();
};

// ---------- what a run is doing, read from its agents

type State = "questions" | "reply" | "failed" | "working" | "done" | "stopped" | "next";
interface Row {
  id: string;
  name: string;
  type?: string | undefined;
  state: State;
  questions: number;
  error?: string | undefined;
  stage: number;
  children: Row[];
}
interface StageRow {
  name: string;
  state: State;
  rows: Row[];
  waiting: { name: string; type: string }[];
}
export interface View_ {
  run: Run;
  stages: StageRow[];
  at: number;
  rows: Row[];
  state: State;
  questions: number;
}

const toRun = (raw: unknown) => runSchema.safeParse(raw).data ?? null;
const ORDER: State[] = ["failed", "questions", "reply", "working", "stopped", "next", "done"];
const worst = (states: State[]) => ORDER.find((state) => states.includes(state)) ?? "next";
interface AgentFacts {
  id: string;
  title: string | null;
  status: string;
  parentAgentId: string | null;
  metadata: Readonly<Record<string, unknown>>;
}

function toView(run: Run, agents: readonly AgentFacts[]): View_ {
  const open = (facts?: AgentFacts) =>
    boardSchema.safeParse(facts?.metadata[ASK_KEY]).data?.open?.questions.length ?? 0;
  const childrenOf = (id: string, stage: number): Row[] =>
    agents
      .filter(({ parentAgentId }) => parentAgentId === id)
      .map((facts) => ({
        id: facts.id,
        name: facts.title ?? "Agent",
        state: facts.status === "error" ? "failed" : facts.status === "idle" ? "done" : "working",
        questions: 0,
        stage,
        children: [],
      }));
  const stages = run.stages.map((stage, i): StageRow => {
    const rows = stage.agents.map((made): Row => {
      const facts = agents.find(({ id }) => id === made.id);
      const children = childrenOf(made.id, i);
      const questions = open(facts);
      const working = facts?.status !== "idle" || children.some(({ state }) => state === "working");
      const state: State = made.error
        ? "failed"
        : made.result
          ? "done"
          : run.stopped
            ? "stopped"
            : questions
              ? "questions"
              : working
                ? "working"
                : "reply";
      return { id: made.id, name: made.name, type: made.type, error: made.error, state, questions, stage: i, children };
    });
    return {
      name: stage.name,
      rows,
      waiting: stage.waiting,
      state: stage.done ? "done" : rows.length ? worst(rows.map(({ state }) => state)) : "next",
    };
  });
  const last = stages.findLastIndex(({ rows }) => rows.length > 0);
  const at = Math.max(last, 0);
  const rows = stages.flatMap((stage) => stage.rows);
  return {
    run,
    stages,
    at,
    rows,
    state: stages[at]!.state,
    questions: rows.reduce((sum, row) => sum + (row.state === "questions" ? row.questions : 0), 0),
  };
}

function useView(workspaceId: string): View_ | null {
  const run = toRun(useWorkspace(workspaceId, (workspace) => workspace.metadata[RUN_KEY]));
  // Called for its re-render: the rows below read more than an agent's reference.
  // A child can work in another workspace, so it is found through its parent.
  const mine = new Set(run?.stages.flatMap(({ agents }) => agents.map(({ id }) => id)));
  const refs = useAgents({
    where: (agent) => mine.has(agent.id) || mine.has(agent.parentAgentId ?? ""),
    orderBy: ["createdAt", "asc"],
  });
  const facts = useFacts(refs.map(({ id }) => id));
  return run ? toView(run, facts) : null;
}

let client: PluginClientContext;
function useFacts(ids: string[]): AgentFacts[] {
  const groups = useAgents({
    where: (agent) => ids.includes(agent.id),
    orderBy: ["createdAt", "asc"],
    groupBy: (agent) =>
      JSON.stringify([agent.id, agent.title, agent.status, agent.parentAgentId, agent.metadata[ASK_KEY] ?? null]),
  });
  return groups.map(({ key }) => {
    const [id, title, status, parentAgentId, board] = JSON.parse(String(key)) as [
      string,
      string,
      string,
      string,
      unknown,
    ];
    return { id, title, status, parentAgentId, metadata: { [ASK_KEY]: board } };
  });
}

const word = (row: { state: State; questions: number }) =>
  ({
    questions: `${row.questions} ${row.questions === 1 ? "question" : "questions"}`,
    reply: "waits for your reply",
    failed: "failed",
    working: "working",
    done: "done",
    stopped: "stopped",
    next: "not started",
  })[row.state];
const needsHuman = ({ state }: { state: State }) => state === "questions" || state === "reply" || state === "failed";

function useTone(look: Look) {
  const { colors } = useStyles(look);
  return (state: State) =>
    state === "failed"
      ? colors.statusDanger
      : state === "questions" || state === "reply"
        ? colors.statusWarning
        : state === "done"
          ? colors.statusSuccess
          : state === "working"
            ? colors.accent
            : colors.foregroundMuted;
}
const ICONS: Record<State, string> = {
  questions: "MessageCircleQuestion",
  reply: "MessageCircle",
  failed: "CircleAlert",
  working: "LoaderCircle",
  done: "CircleCheck",
  stopped: "CircleStop",
  next: "Circle",
};
const StateIcon = ({ look, state, size = 16 }: { look: Look; state: State; size?: number }) => (
  <Icon name={ICONS[state]} size={size} color={useTone(look)(state)} />
);

// ---------- shared by all three: the chat with the question sheet, and what is said above it

function Strip({ look, tone, children }: { look: Look; tone: State; children: ReactNode }) {
  const s = useStyles(look);
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderColor: s.colors.border,
        backgroundColor: s.colors.surface1,
      }}
    >
      <StateIcon look={look} state={tone} />
      {children}
    </View>
  );
}

function Chat({
  look,
  view,
  row,
  go,
  hint = true,
}: {
  look: Look;
  view: View_;
  row: Row;
  go: (id: string) => void;
  hint?: boolean;
}) {
  const s = useStyles(look);
  const toast = useToast();
  const { open } = useBoard(row.id);
  const [inChat, setInChat] = useState<string>();
  const child = !view.rows.some(({ id }) => id === row.id);
  const sheet = open !== null && inChat !== open.id && row.state === "questions";
  const now = view.stages[view.at]!;
  const earlier = row.stage < view.at;
  const other = hint && view.rows.find((r) => r.id !== row.id && r.stage === view.at && needsHuman(r));
  return (
    <View style={{ flex: 1 }}>
      {row.state === "failed" ? (
        <Strip look={look} tone="failed">
          <Text style={{ ...s.text, flex: 1, minWidth: 200 }}>{row.error ?? "This agent failed."}</Text>
          <Button look={look} kind="main" label="Retry stage" onPress={() => toast.show("Not in this prototype")} />
        </Strip>
      ) : row.state === "stopped" ? (
        <Strip look={look} tone="stopped">
          <Text style={{ ...s.text, flex: 1, minWidth: 200 }}>You stopped this run.</Text>
          <Button look={look} kind="main" label="Retry stage" onPress={() => toast.show("Not in this prototype")} />
        </Strip>
      ) : earlier ? (
        <Strip look={look} tone={now.state}>
          <Text style={{ ...s.text, flex: 1, minWidth: 160 }}>
            {view.stages[row.stage]!.name} is done. {now.name}: {word(view.rows.findLast((r) => r.stage === view.at)!)}
          </Text>
          <Button look={look} label={`Go to ${now.name}`} onPress={() => go("")} />
        </Strip>
      ) : other ? (
        <Strip look={look} tone={other.state}>
          <Text style={{ ...s.text, flex: 1, minWidth: 160 }}>
            {other.name}: {word(other)}
          </Text>
          <Button look={look} label="Go there" onPress={() => go(other.id)} />
        </Strip>
      ) : view.stages.every(({ state }) => state === "done") ? (
        <Strip look={look} tone="done">
          <Text style={s.text}>The pull request is ready for review.</Text>
        </Strip>
      ) : null}
      <View style={{ flex: 1 }}>
        <AgentChat
          key={row.id}
          agentId={row.id}
          composer={
            sheet
              ? false
              : {
                  controls: "none",
                  placeholder: open
                    ? "Or reply in the chat"
                    : child
                      ? "Message this child agent"
                      : row.state === "done"
                        ? "This stage is done. You can still talk to its agent"
                        : "Message",
                }
          }
        />
      </View>
      {sheet ? (
        <Stepper key={open.id} look={look} agentId={row.id} round={open} onChat={() => setInChat(open.id)} />
      ) : null}
      {open && !sheet && row.state === "questions" ? (
        <View style={{ padding: 8 }}>
          <Button look={look} label="Back to the questions" onPress={() => setInChat(undefined)} />
        </View>
      ) : null}
    </View>
  );
}

function Controls({ look }: { look: Look }) {
  const s = useStyles(look);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Run controls"
        onPress={() => setOpen(true)}
        style={{ width: s.touch, height: s.touch, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name="Ellipsis" size={18} color={s.colors.foregroundMuted} />
      </Pressable>
      <Modal title="This run" open={open} onOpenChange={setOpen}>
        <Modal.Content>
          {["Stop run", "Retry stage", "Set result by hand"].map((label) => (
            <Button
              key={label}
              look={look}
              label={label}
              onPress={() => {
                setOpen(false);
                toast.show("Not in this prototype");
              }}
            />
          ))}
        </Modal.Content>
      </Modal>
    </>
  );
}

function RowLine({
  look,
  row,
  on,
  indent = 0,
  onPress,
}: {
  look: Look;
  row: Row;
  on: boolean;
  indent?: number;
  onPress: () => void;
}) {
  const s = useStyles(look);
  const tone = useTone(look);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.name}, ${word(row)}`}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: s.touch,
        paddingVertical: 4,
        paddingRight: 8,
        paddingLeft: 8 + indent * 18,
        borderRadius: 8,
        backgroundColor: on ? s.colors.surface2 : "transparent",
      }}
    >
      <StateIcon look={look} state={row.state} size={14} />
      <View style={{ flex: 1 }}>
        <Text style={s.text} numberOfLines={1}>
          {row.name}
        </Text>
        {row.type || needsHuman(row) ? (
          <Text style={{ ...s.muted, color: needsHuman(row) ? tone(row.state) : s.colors.foregroundMuted }}>
            {[row.type, needsHuman(row) ? word(row) : null].filter(Boolean).join(" · ")}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const allRows = (view: View_) => view.rows.flatMap((row) => [row, ...row.children]);
interface LayoutProps {
  look: Look;
  view: View_;
  row: Row;
  picked: boolean;
  go: (id: string) => void;
}

// ---------- A: stages on top

function LayoutA({ look, view, row, go }: LayoutProps) {
  const s = useStyles(look);
  const tone = useTone(look);
  const compact = look.layout.compact;
  const stage = view.stages[row.stage]!;
  const tabs = stage.rows.flatMap((r) => [r, ...r.children]);
  const jump = (i: number) => {
    const target = view.stages[i]?.rows;
    if (target?.length) go(i === view.at ? "" : target[0]!.id);
  };
  const arrow = (to: number, name: string, label: string) => {
    const off = !view.stages[to]?.rows.length;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={off}
        onPress={() => jump(to)}
        style={{
          width: s.touch,
          height: s.touch,
          alignItems: "center",
          justifyContent: "center",
          opacity: off ? 0.3 : 1,
        }}
      >
        <Icon name={name} size={18} color={s.colors.foreground} />
      </Pressable>
    );
  };
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 8, paddingVertical: 4, gap: 4 }}>
        {compact ? (
          <>
            {arrow(row.stage - 1, "ChevronLeft", "Earlier stage")}
            <View style={{ flex: 1, alignItems: "center" }}>
              <Text style={s.strong} numberOfLines={1}>
                {stage.name}
              </Text>
              <Text style={{ ...s.muted, color: tone(stage.state) }}>
                Stage {row.stage + 1} of {view.stages.length}
              </Text>
            </View>
            {arrow(row.stage + 1, "ChevronRight", "Later stage")}
          </>
        ) : (
          <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 2 }}>
            {view.stages.map((item, i) => (
              <View key={item.name} style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                {i > 0 ? <Icon name="ChevronRight" size={14} color={s.colors.foregroundMuted} /> : null}
                <Pressable
                  accessibilityRole="tab"
                  accessibilityLabel={`${item.name}, ${item.state}`}
                  disabled={item.rows.length === 0}
                  onPress={() => jump(i)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    minHeight: s.touch,
                    paddingHorizontal: 10,
                    borderRadius: 8,
                    backgroundColor: i === row.stage ? s.colors.surface2 : "transparent",
                  }}
                >
                  <StateIcon look={look} state={item.state} />
                  <Text style={{ ...s.text, color: item.rows.length ? s.colors.foreground : s.colors.foregroundMuted }}>
                    {item.name}
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}
        <Controls look={look} />
      </View>
      {tabs.length > 1 || stage.waiting.length > 0 ? (
        <View style={{ borderTopWidth: 1, borderColor: s.colors.border }}>
          <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 8 }}>
            {tabs.map((item) => (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityLabel={`${item.name}, ${word(item)}`}
                onPress={() => go(item.id)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  minHeight: s.touch,
                  paddingHorizontal: 10,
                  borderBottomWidth: 2,
                  borderColor: item.id === row.id ? s.colors.accent : "transparent",
                }}
              >
                <StateIcon look={look} state={item.state} size={14} />
                <Text style={{ ...s.text, color: item.id === row.id ? s.colors.foreground : s.colors.foregroundMuted }}>
                  {item.name}
                </Text>
                {item.state === "questions" ? (
                  <Text style={{ ...s.muted, color: tone("questions") }}>{item.questions}</Text>
                ) : null}
              </Pressable>
            ))}
            {stage.waiting.length > 0 ? (
              <Text style={{ ...s.muted, alignSelf: "center", paddingHorizontal: 10 }}>
                {stage.waiting.length} tickets waiting
              </Text>
            ) : null}
          </ScrollView>
        </View>
      ) : null}
      <View style={{ flex: 1, borderTopWidth: 1, borderColor: s.colors.border }}>
        <Chat look={look} view={view} row={row} go={go} />
      </View>
    </>
  );
}

// ---------- B: outline

function Outline({ look, view, row, go }: Omit<LayoutProps, "picked">) {
  const s = useStyles(look);
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 8, gap: 2 }}>
      {view.stages.map((stage, i) => {
        // A stage with one agent is that agent, so the two share a line.
        const single = stage.rows.length === 1 ? stage.rows[0]! : null;
        return (
          <View key={stage.name} style={{ gap: 2 }}>
            {single ? (
              <RowLine
                look={look}
                row={{ ...single, name: stage.name }}
                on={single.id === row.id}
                onPress={() => go(i === view.at ? "" : single.id)}
              />
            ) : (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: s.touch, paddingLeft: 8 }}>
                <StateIcon look={look} state={stage.state} size={14} />
                <Text style={{ ...s.text, color: stage.rows.length ? s.colors.foreground : s.colors.foregroundMuted }}>
                  {stage.name}
                </Text>
              </View>
            )}
            {(single ? single.children : stage.rows.flatMap((r) => [r, ...r.children])).map((item) => (
              <RowLine
                key={item.id}
                look={look}
                row={item}
                indent={1}
                on={item.id === row.id}
                onPress={() => go(item.id)}
              />
            ))}
            {stage.waiting.map(({ name, type }) => (
              <View key={name} style={{ paddingLeft: 48, paddingVertical: 4 }}>
                <Text style={{ ...s.text, color: s.colors.foregroundMuted }} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={s.muted}>{type} · starts when there is room</Text>
              </View>
            ))}
          </View>
        );
      })}
    </ScrollView>
  );
}

function LayoutB({ look, view, row, picked, go }: LayoutProps) {
  const s = useStyles(look);
  // A phone opens on the list only when there is something to choose from.
  const [list, setList] = useState(!picked && view.stages[view.at]!.rows.length > 1);
  const header = (title: string, detail: string) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, paddingVertical: 4 }}>
      {look.layout.compact && !list ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to the run"
          onPress={() => setList(true)}
          style={{ flexDirection: "row", alignItems: "center", minHeight: s.touch, paddingHorizontal: 4 }}
        >
          <Icon name="ChevronLeft" size={18} color={s.colors.accent} />
          <Text style={{ ...s.text, color: s.colors.accent }}>Run</Text>
        </Pressable>
      ) : null}
      <View style={{ flex: 1, paddingHorizontal: 4 }}>
        <Text style={s.strong} numberOfLines={1}>
          {title}
        </Text>
        <Text style={s.muted} numberOfLines={1}>
          {detail}
        </Text>
      </View>
      <Controls look={look} />
    </View>
  );
  const goTo = (id: string) => {
    go(id);
    setList(false);
  };
  const stage = view.stages[row.stage]!.name;
  const chat = <Chat look={look} view={view} row={row} go={goTo} />;
  if (look.layout.compact) {
    return (
      <>
        {list
          ? header("Run", view.run.work)
          : header(row.name, row.name === stage ? word(row) : `${stage} · ${word(row)}`)}
        <View style={{ flex: 1, borderTopWidth: 1, borderColor: s.colors.border }}>
          {list ? <Outline look={look} view={view} row={row} go={goTo} /> : chat}
        </View>
      </>
    );
  }
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <View style={{ width: 290, borderRightWidth: 1, borderColor: s.colors.border }}>
        {header("Run", view.run.work)}
        <Outline look={look} view={view} row={row} go={goTo} />
      </View>
      <View style={{ flex: 1 }}>{chat}</View>
    </View>
  );
}

// ---------- C: what needs you

function LayoutC({ look, view, row, go }: LayoutProps) {
  const s = useStyles(look);
  const tone = useTone(look);
  const [open, setOpen] = useState(false);
  const rows = allRows(view);
  const waiting = view.stages.flatMap((stage) => stage.waiting);
  const mine = rows.filter(needsHuman);
  const next = mine[(mine.findIndex(({ id }) => id === row.id) + 1) % Math.max(mine.length, 1)];
  const group = (title: string, items: Row[]) =>
    items.length ? (
      <View style={{ gap: 2 }}>
        <Text style={{ ...s.muted, paddingLeft: 8 }}>{title}</Text>
        {items.map((item) => (
          <RowLine
            key={item.id}
            look={look}
            row={{
              ...item,
              type: item.name === view.stages[item.stage]!.name ? item.type : view.stages[item.stage]!.name,
            }}
            on={item.id === row.id}
            onPress={() => {
              go(
                item.stage === view.at && view.stages[view.at]!.rows.length === 1 && view.rows.includes(item)
                  ? ""
                  : item.id,
              );
              setOpen(false);
            }}
          />
        ))}
      </View>
    ) : null;
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, paddingVertical: 4 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="All agents of this run"
          onPress={() => setOpen(!open)}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            minHeight: s.touch,
            paddingHorizontal: 4,
          }}
        >
          <StateIcon look={look} state={row.state} />
          <Text style={{ ...s.strong, flexShrink: 1 }} numberOfLines={1}>
            {row.name}
          </Text>
          <Text style={s.muted} numberOfLines={1}>
            stage {row.stage + 1} of {view.stages.length}
          </Text>
          <Icon name={open ? "ChevronUp" : "ChevronDown"} size={16} color={s.colors.foregroundMuted} />
        </Pressable>
        {mine.length > 1 && next ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              go(next.id);
              setOpen(false);
            }}
            style={{
              minHeight: s.touch,
              justifyContent: "center",
              paddingHorizontal: 12,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: tone("questions"),
            }}
          >
            <Text style={{ ...s.text, color: tone("questions") }}>{mine.length} need you · Next</Text>
          </Pressable>
        ) : null}
        <Controls look={look} />
      </View>
      <View style={{ flex: 1, borderTopWidth: 1, borderColor: s.colors.border }}>
        {open ? (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 8, gap: 16, maxWidth: 640 }}>
            {group("Needs you", mine)}
            {group(
              "Working",
              rows.filter(({ state }) => state === "working"),
            )}
            {waiting.length ? (
              <View style={{ gap: 2, paddingLeft: 8 }}>
                <Text style={s.muted}>Starts when there is room</Text>
                {waiting.map(({ name }) => (
                  <Text key={name} style={{ ...s.text, color: s.colors.foregroundMuted }}>
                    {name}
                  </Text>
                ))}
              </View>
            ) : null}
            {group(
              "Done",
              rows.filter(({ state }) => state === "done" || state === "stopped"),
            )}
            <Text style={{ ...s.muted, paddingLeft: 8 }}>
              Still to come:{" "}
              {view.stages
                .filter(({ state }) => state === "next")
                .map(({ name }) => name)
                .join(", ") || "nothing"}
            </Text>
          </ScrollView>
        ) : (
          <Chat look={look} view={view} row={row} go={go} hint={false} />
        )}
      </View>
    </>
  );
}

// ---------- before there is a run

function useDeliver(workspaceId: string) {
  const start = useRpc(startRpc);
  return (route: Route, work: string, again: boolean) => void begin(start, workspaceId, route, work, again);
}
async function begin(
  start: (input: {
    workspaceId: string;
    route: Route;
    work: string;
    again: boolean;
  }) => Promise<{ refused: Refusal[] }>,
  workspaceId: string,
  route: Route,
  work: string,
  again: boolean,
) {
  setStart(workspaceId, { route, work, state: "starting", refused: [] });
  try {
    const { refused } = await start({ workspaceId, route, work, again });
    setStart(workspaceId, refused.length ? { route, work, state: "refused", refused } : undefined);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    setStart(workspaceId, {
      route,
      work,
      state: "refused",
      refused: [{ title: "The run could not start", detail, action: "none" }],
    });
  }
}

function Work({ look, work }: { look: Look; work: string }) {
  const s = useStyles(look);
  return (
    <View style={{ ...s.card, padding: 12, gap: 4 }}>
      <Text style={s.muted}>Your work</Text>
      <Text style={s.text} selectable>
        {work}
      </Text>
    </View>
  );
}

function BeforeRun({ look, workspaceId, start }: { look: Look; workspaceId: string; start: Start }) {
  const s = useStyles(look);
  const toast = useToast();
  const deliver = useDeliver(workspaceId);
  const { route, work, state, refused } = start;
  const first = route === "complex" ? "Chart" : "Refine";
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: look.layout.compact ? 16 : 24, gap: 16, maxWidth: 720 }}
    >
      {state === "starting" ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <StateIcon look={look} state="working" />
          <Text style={s.strong}>Starting {first}…</Text>
        </View>
      ) : (
        <Text style={s.strong}>{route ? "The run did not start" : "Which way should this go?"}</Text>
      )}
      <Work look={look} work={work} />
      {refused.map(({ title, detail, action }) => (
        <View key={title} style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ paddingTop: 2 }}>
            <StateIcon look={look} state="failed" />
          </View>
          <View style={{ flex: 1, gap: 6, alignItems: "flex-start" }}>
            <Text style={s.text}>{title}</Text>
            <Text style={s.muted}>{detail}</Text>
            {action === "settings" ? (
              <Button look={look} label="Open the settings" onPress={() => toast.show("Not in this prototype")} />
            ) : null}
          </View>
        </View>
      ))}
      {state === "refused" && route ? (
        <View style={{ alignItems: "flex-start" }}>
          <Button look={look} kind="main" label="Start again" onPress={() => deliver(route, work, true)} />
        </View>
      ) : null}
      {state === "refused" && !route ? (
        <View style={{ gap: 12 }}>
          <Text style={s.muted}>Next time, name it: /deliver simple … or /deliver complex …</Text>
          {(
            [
              ["simple", "Start as Simple", "One conversation settles it, then spec, tickets and implementation."],
              [
                "complex",
                "Start as Complex",
                "Many unknowns: it is charted as a map first, and worked ticket by ticket.",
              ],
            ] as const
          ).map(([key, label, detail]) => (
            <View key={key} style={{ gap: 4, alignItems: "flex-start" }}>
              <Button look={look} label={label} onPress={() => deliver(key, work, false)} />
              <Text style={s.muted}>{detail}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}

function Exists({ look, workspaceId, work }: { look: Look; workspaceId: string; work: string }) {
  const s = useStyles(look);
  const toast = useToast();
  return (
    <View
      style={{
        gap: 8,
        padding: 12,
        borderBottomWidth: 1,
        borderColor: s.colors.border,
        backgroundColor: s.colors.surface1,
      }}
    >
      <Text style={s.text}>This workspace already has its run. New work needs a new workspace.</Text>
      <Text style={s.muted} numberOfLines={3}>
        {work}
      </Text>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          look={look}
          label="Copy your text"
          onPress={() => void copyText(work).then(() => toast.show("Copied"))}
        />
        <Button look={look} label="Dismiss" onPress={() => setStart(workspaceId, undefined)} />
      </View>
    </View>
  );
}

// ---------- the tab

function RunTab({ theme, layout, workspaceId }: PluginWorkspacePanelProps) {
  const look = { theme, layout };
  const s = useStyles(look);
  const current = useSyncExternalStore(subscribe, () => variant);
  const start = useSyncExternalStore(subscribe, () => starts[workspaceId]);
  const view = useView(workspaceId);
  // Empty follows the run: the active stage, and in it the first agent that needs the human.
  const [chosen, go] = useState("");
  const Layout = { A: LayoutA, B: LayoutB, C: LayoutC }[current];
  let body: ReactNode;
  if (view && view.rows.length > 0) {
    const active = view.stages[view.at]!.rows;
    const row =
      allRows(view).find(({ id }) => id === chosen) ??
      active.find(needsHuman) ??
      active.find((r) => r.state === "working") ??
      active[0]!;
    body = (
      <>
        {start?.state === "exists" ? <Exists look={look} workspaceId={workspaceId} work={start.work} /> : null}
        <Layout key={current} look={look} view={view} row={row} picked={chosen !== ""} go={go} />
      </>
    );
  } else if (start) {
    body = <BeforeRun look={look} workspaceId={workspaceId} start={start} />;
  } else {
    body = (
      <View style={{ flex: 1, padding: 24, gap: 8 }}>
        <Text style={s.strong}>No run here yet</Text>
        <Text style={s.muted}>Start one from a chat in this workspace: /deliver simple … or /deliver complex …</Text>
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: s.colors.surface0 }}>
      <View style={{ flex: 1 }}>{body}</View>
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
            onPress={() => {
              variant = key;
              changed();
            }}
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

// ---------- the long first prompt

const promptSchema = z.object({ stage: z.string(), input: z.string(), text: z.string() });
function PromptRow({ item, theme, layout }: PluginTimelineItemProps<z.output<typeof promptSchema>>) {
  const look = { theme, layout };
  const s = useStyles(look);
  const [open, setOpen] = useState(false);
  const { stage, input, text } = item.data;
  return (
    <View style={{ ...s.card, padding: 12, gap: 6 }}>
      <Text style={s.muted}>{stage} started with</Text>
      <Text style={s.text} selectable>
        {input}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: layout.compact ? 36 : 24 }}
      >
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={14} color={s.colors.foregroundMuted} />
        <Text style={s.muted}>{open ? "Hide" : "Show"} the full prompt</Text>
      </Pressable>
      {open ? <Markdown>{text}</Markdown> : null}
    </View>
  );
}

// ---------- the badge and the header button

function badgeOf(view: View_): { label: string; tone: "muted" | "success" | "warning" | "danger"; icon: string } {
  const stage = view.stages[view.at]!.name;
  if (view.stages.every(({ state }) => state === "done"))
    return { label: "PR ready", tone: "success", icon: "CircleCheck" };
  if (view.state === "failed") return { label: `${stage} failed`, tone: "danger", icon: "CircleAlert" };
  if (view.state === "stopped") return { label: `${stage} stopped`, tone: "muted", icon: "CircleStop" };
  if (view.questions > 0)
    return {
      label: `${stage} · ${word({ state: "questions", questions: view.questions })}`,
      tone: "warning",
      icon: "MessageCircleQuestion",
    };
  if (view.state === "reply") return { label: `${stage} · reply`, tone: "warning", icon: "MessageCircle" };
  return { label: stage, tone: "muted", icon: "LoaderCircle" };
}

function Badge({ workspaceId }: PluginWorkspaceRowBadgeItemProps) {
  const view = useView(workspaceId);
  const known = view !== null;
  const badge = view ? badgeOf(view) : null;
  useEffect(() => (known ? addButton(workspaceId) : undefined), [known, workspaceId]);
  return badge ? <WorkspaceRowBadge {...badge} /> : null;
}

const buttons = new Map<string, PluginButtonRegistration>();
function addButton(workspaceId: string) {
  if (buttons.has(workspaceId)) return;
  buttons.set(
    workspaceId,
    client.addHeaderButton({
      id: "run",
      workspaceId,
      button: {
        title: "Open Deliverer",
        icon: "Package",
        label: "Deliverer",
        behavior: { kind: "action", onPress: () => void client.workspaceLayout(workspaceId).open({ panelId: "run" }) },
      },
    }),
  );
}

export function contributePrototypeRun(context: PluginClientContext) {
  client = context;
  client.addWorkspacePanel({ id: "run", title: "Deliverer", icon: "Package", Component: RunTab });
  client.addWorkspaceRowBadgeItem({ id: "run", title: "Deliverer", icon: "Package", Component: Badge });
  client.addSlashCommand({
    name: "deliver",
    description: "Run this work from a first idea to a pull request",
    argumentHint: "simple|complex <work>",
    context: "workspace",
    onSubmit({ args, workspace, workspaceLayout, rpc }) {
      const [, named, rest] = /^(simple|complex)?\s*([\s\S]*)$/i.exec(args) ?? [];
      const work = (rest ?? "").trim();
      if (!work) throw new Error("Say what to deliver: /deliver simple|complex <work>");
      const route = (named?.toLowerCase() as Route | undefined) ?? null;
      if (toRun(workspace.metadata[RUN_KEY])) setStart(workspace.id, { route, work, state: "exists", refused: [] });
      else if (route) void begin((input) => rpc(startRpc, input), workspace.id, route, work, false);
      else setStart(workspace.id, { route, work, state: "refused", refused: [] });
      workspaceLayout.open({ panelId: "run" });
    },
  });
  client.addTimelineTransformer({
    id: "prompt",
    query: { itemType: "user_message" },
    transform({ item }) {
      if (!item.text.startsWith(PROMPT_START)) return undefined;
      const read = (name: string) => new RegExp(`<!-- ${name}: (.*) -->`).exec(item.text)?.[1] ?? "";
      const text = item.text.replaceAll(/^(<!--.*-->|>>> .*)$/gm, "").trim();
      return {
        items: [
          { type: "plugin", kind: "prompt", version: 1, data: { stage: read("stage"), input: read("input"), text } },
        ],
      };
    },
  });
  client.addTimelineRenderer({ kind: "prompt", version: 1, schema: promptSchema, Component: PromptRow });
}
