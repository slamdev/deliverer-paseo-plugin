import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { RunView, Settable } from "../shared/run";
import { RESULT_FIELDS, type ResultField, setResultRpc, uncommittedFilesRpc } from "../shared/set-result";
import { type StageId, STAGE_NAMES } from "../shared/stages";
import { Button, type Look, useStyles } from "./look";
import { reasonOf } from "./use-answers";

const ISSUE = "The web address of an issue, or the path of a file from the repository root";

interface Entry {
  // How it is called among others that the stage could have instead.
  choice: string;
  // Missing for what is not typed.
  hint?: string;
}

const ENTRIES: Record<ResultField, Entry> = {
  briefing: { choice: "Briefing", hint: ISSUE },
  map: { choice: "Map", hint: `${ISSUE}. A map agent then looks for the tickets that can be worked.` },
  ticket: { choice: "One ticket is closed" },
  complete: { choice: "The whole map is complete" },
  spec: { choice: "Spec", hint: ISSUE },
  tickets: {
    choice: "Tickets",
    hint: "One per line, blockers first: the ticket's web address or path, a space, its title",
  },
  pr: { choice: "PR", hint: "Its web address" },
  branch: { choice: "Branch, without a forge", hint: "Its name" },
};

interface Props {
  look: Look;
  workspaceId: string;
  run: RunView;
  // The stage that the human opened the form for, or `null` while it is closed.
  stage: StageId | null;
  onClose: () => void;
}

// Asks for what a stage's agent would report. To send it is the confirmation.
export function SetResult({ look, workspaceId, run, stage, onClose }: Props) {
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title={stage ? `Set the result of ${STAGE_NAMES[stage]}` : ""}
      open={stage !== null}
      onOpenChange={(open) => !open && !sending && onClose()}
    >
      {stage && (
        <Modal.Content>
          <Form {...{ look, workspaceId, run, stage, onClose, sending, setSending }} />
        </Modal.Content>
      )}
    </Modal>
  );
}

const NOTHING: Omit<Settable, "stage"> = { working: [], tickets: [] };

interface FormProps extends Props {
  stage: StageId;
  sending: boolean;
  setSending: (sending: boolean) => void;
}

function Form({ look, workspaceId, run, stage, onClose, sending, setSending }: FormProps) {
  const styles = useStyles(look);
  const setResult = useRpc(setResultRpc);
  const listFiles = useRpc(uncommittedFilesRpc);
  const files = useQuery({
    queryKey: ["uncommitted files", workspaceId],
    queryFn: () => listFiles({ workspaceId }),
    // What was there when the form was last open says nothing.
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    networkMode: "always",
  });
  // What the run waits for can change while the form is open. The server then refuses the result.
  const { working, tickets } = run.settable?.stage === stage ? run.settable : NOTHING;
  const offered: readonly ResultField[] = RESULT_FIELDS[stage];
  const choices = offered.filter((one) => one !== "ticket" || tickets.length > 0);
  const [chosen, setChosen] = useState<ResultField>();
  // The only one needs no choice.
  const field = choices.length === 1 ? choices[0] : chosen;
  // Per kind of result, so that a look at another one loses nothing.
  const [values, setValues] = useState<Partial<Record<ResultField, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);

  const value = (field && values[field]) ?? "";
  const stopped = field === "ticket" ? (tickets.find(({ reference }) => reference === value)?.working ?? []) : working;
  const enter = (entered: string) => {
    if (field) setValues({ ...values, [field]: entered });
    setProblem(null);
  };

  async function send(sent: ResultField) {
    setSending(true);
    try {
      const { refused } = await setResult({ workspaceId, stage, field: sent, value });
      setProblem(refused);
      if (refused === null) onClose();
    } catch (error) {
      setProblem(reasonOf(error));
    }
    setSending(false);
  }

  return (
    <>
      <Text style={styles.text}>The run goes on with this as if the stage's agent had reported it.</Text>
      {choices.length > 1 && (
        <Choices
          look={look}
          label="Result"
          options={choices.map((one) => ({ id: one, label: ENTRIES[one].choice }))}
          chosen={field}
          onChoose={(id) => {
            setChosen(id);
            setProblem(null);
          }}
        />
      )}
      {field === "ticket" && (
        <Choices
          look={look}
          label="Ticket"
          options={tickets.map(({ reference, title }) => ({ id: reference, label: title, detail: reference }))}
          chosen={value}
          onChoose={enter}
        />
      )}
      {field && ENTRIES[field].hint && (
        <View style={{ gap: 4 }}>
          {choices.length === 1 && <Text style={styles.text}>{ENTRIES[field].choice}</Text>}
          <TextInput
            key={field}
            accessibilityLabel={ENTRIES[field].choice}
            value={value}
            multiline={field === "tickets"}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={enter}
            style={{
              ...styles.text,
              ...styles.field,
              backgroundColor: styles.colors.surface0,
              ...(field === "tickets" && { minHeight: 120, textAlignVertical: "top" }),
            }}
          />
          <Text style={styles.detail}>{ENTRIES[field].hint}</Text>
        </View>
      )}
      {stopped.length > 0 && (
        <Notice look={look} text="These agents still work on it. They are stopped, and their open questions close.">
          {stopped}
        </Notice>
      )}
      {run.stopped && (
        <Notice look={look} text="This run is stopped. It goes on with this, and so do all its other agents." />
      )}
      {files.data && files.data.files.length > 0 && (
        <Notice look={look} text="These files are not committed. They stay as they are.">
          {files.data.files}
        </Notice>
      )}
      {files.error && (
        <Notice look={look} text="It could not be checked which files are not committed.">
          {[reasonOf(files.error)]}
        </Notice>
      )}
      {problem !== null && (
        <Text accessibilityRole="alert" style={styles.danger}>
          {problem}
        </Text>
      )}
      <Button
        look={look}
        main
        label="Set result"
        disabled={sending || !field || (field !== "complete" && value.trim() === "")}
        onPress={() => field && void send(field)}
      />
    </>
  );
}

interface ChoicesProps<Id extends string> {
  look: Look;
  label: string;
  options: { id: Id; label: string; detail?: string }[];
  chosen: string | undefined;
  onChoose: (id: Id) => void;
}

function Choices<Id extends string>({ look, label, options, chosen, onChoose }: ChoicesProps<Id>) {
  const { colors, field, text, detail: small } = useStyles(look);
  return (
    <View role="radiogroup" aria-label={label} style={{ gap: 6 }}>
      {options.map(({ id, label: name, detail }) => {
        const picked = id === chosen;
        return (
          <Pressable
            key={id}
            role="radio"
            aria-label={name}
            aria-checked={picked}
            onPress={() => onChoose(id)}
            style={{
              ...field,
              flexDirection: "row",
              gap: 10,
              borderColor: picked ? colors.accent : colors.border,
              backgroundColor: picked ? colors.surface2 : colors.surface0,
            }}
          >
            <View style={{ paddingTop: 2 }}>
              <Icon
                name={picked ? "CircleDot" : "Circle"}
                size={16}
                color={picked ? colors.accent : colors.foregroundMuted}
              />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={text}>{name}</Text>
              {detail && <Text style={small}>{detail}</Text>}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

function Notice({ look, text, children = [] }: { look: Look; text: string; children?: string[] }) {
  const styles = useStyles(look);
  return (
    <View role="note" style={{ ...styles.card, padding: 12, gap: 4 }}>
      <Text style={styles.text}>{text}</Text>
      {children.map((line, index) => (
        <Text key={index} style={styles.detail} selectable>
          {line}
        </Text>
      ))}
    </View>
  );
}
