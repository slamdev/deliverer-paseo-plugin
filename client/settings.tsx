import { type PluginSurfaceProps, usePaseo, useRpc } from "@getpaseo/plugin/client";
import {
  Modal,
  SettingsAction,
  SettingsCard,
  SettingsRow as SettingsLine,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  TextInput,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, useState } from "react";
import { Pressable, Text, type TextInputProps, View } from "react-native";
import {
  choose,
  type Field,
  type FieldState,
  mayAskForPermission,
  offeredProviders,
  onlyClaude,
  type Provider,
  readRow,
  startingClaudeRow,
} from "../shared/choices";
import { reasonOf } from "../shared/reason-of";
import { reviewRulesRpc } from "../shared/review-rules";
import {
  activeReviewers,
  type CustomReviewer,
  customReviewerFaults,
  REVIEWER_IDS,
  REVIEWER_NAMES,
  type ReviewerId,
  ROW_LABELS,
  type RowName,
  rowInEffect,
  type Settings,
  type SettingsRow,
  shownName,
} from "../shared/settings";
import { PHASES, type StageId } from "../shared/stages";
import shipped from "../shared/tried-commit.generated.json";
import { Button, useStyles } from "./look";
import { useChanges } from "./use-changes";

const FIELDS: [Field, string][] = [
  ["provider", "Provider"],
  ["model", "Model"],
  ["thinking", "Thinking"],
  ["mode", "Mode"],
];

const SAME_AS_DEFAULT = "Same as Default";
const REVIEWS = "Applies to the agent that checks the findings, not to the reviewers.";
const IMPLEMENTS =
  "Applies to every child agent under Implement, Settle and Merge, and to those that fix what Review finds.";

interface OptionalRow {
  name: RowName;
  // What it says while it is off and while it is on.
  off: string;
  on?: string;
}

const IMPLEMENTER_ROW: OptionalRow = {
  name: "implementer",
  off: `Same as Implement. ${IMPLEMENTS}`,
  on: IMPLEMENTS,
};
const REVIEW_ROW: OptionalRow = { name: "review", off: `${SAME_AS_DEFAULT}. ${REVIEWS}`, on: REVIEWS };

const REVIEWER_HINTS: Record<ReviewerId, string> = {
  codeReview:
    "Claude's /code-review looks at the draft PR after Settle, and what it finds is fixed. The thinking level is also the effort of the command.",
  securityReview: "Claude's /security-review looks at the draft PR after Settle, and what it finds is fixed.",
};
// It becomes the title of an agent, for which Paseo's `create_agent` takes no more.
const REVIEWER_NAME_LENGTH = 60;
const NEEDS_CLAUDE = "Needs Claude, and Paseo has no Claude provider that is switched on and works.";

export function SettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const paseo = usePaseo();
  const { settings, shown, saving, type, leave, press } = useChanges();
  // The id of the custom reviewer that the human is asked about.
  const [removing, setRemoving] = useState<string | null>(null);
  const providers = useQuery({
    queryKey: ["providers"],
    queryFn: () => paseo.providers.waitForReady(),
    // By default React Query keeps the screen loading for seconds before it shows an error.
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (settings.status === "error") {
    return (
      <Problem
        title="Could not load the settings"
        reason={settings.error}
        action="Try again"
        onPress={settings.reload}
      />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Notice>
        <SettingsLine
          label="These settings cannot be read"
          error={settings.error}
          hint="They are left as they are. If a newer version of the plugin stored them, install that version again to use them."
        />
      </Notice>
    );
  }
  if (providers.error && !providers.isFetching && !providers.data) {
    return (
      <Problem
        title="Could not load the providers"
        reason={providers.error.message}
        action="Try again"
        onPress={providers.refetch}
      />
    );
  }
  if (settings.status === "loading" || !providers.data) {
    return (
      <Notice>
        <SettingsLine label="Loading…" />
      </Notice>
    );
  }

  const { saveError, reload } = settings;
  const { rows, review, parallelConversations, skillsDirectory } = shown(settings.values);
  const change = (part: (now: Settings) => Partial<Settings>) => press((now) => ({ ...now, ...part(now) }));
  const changeRow = (name: RowName, row: SettingsRow | null) =>
    change((now) => ({ rows: { ...now.rows, [name]: row } }));
  const fieldsOf = (name: RowName) =>
    rowFields({
      row: rows[name],
      providers: providers.data.entries,
      disabled: saving,
      theme,
      onChange: (row) => changeRow(name, row),
    });
  const optionalRow = ({ name, off, on }: OptionalRow) => (
    <SettingsCard key={name} testID={`settings-row-${name}`}>
      <SettingsSwitch
        label={ROW_LABELS[name]}
        hint={rows[name] ? on : off}
        value={rows[name] !== null}
        disabled={saving || rows.default === null}
        onValueChange={(isOn) => changeRow(name, isOn ? rowInEffect(rows, name) : null)}
      />
      {rows[name] && fieldsOf(name)}
    </SettingsCard>
  );
  const stageRow = (name: RowName) => optionalRow({ name, off: SAME_AS_DEFAULT });
  const customCard = (reviewer: CustomReviewer) => {
    const { id, isOn, name, prompt, row } = reviewer;
    const { hasNoName, sharedName, hasNoPrompt } = customReviewerFaults(review, reviewer);
    const nameError = hasNoName ? "Give it a name." : sharedName !== null ? "Another reviewer has this name." : null;
    const update = (part: Partial<CustomReviewer>) => (now: Settings) => ({
      ...now,
      review: {
        ...now.review,
        custom: now.review.custom.map((one) => (one.id === id ? { ...one, ...part } : one)),
      },
    });
    return (
      <SettingsCard key={id} testID={`settings-row-${id}`}>
        <SettingsSwitch
          label={shownName(reviewer)}
          value={isOn}
          disabled={saving || (!isOn && rows.default === null)}
          onValueChange={(next) => press(update({ isOn: next, row: row ?? (next ? rows.default : null) }))}
        />
        <TextField
          label="Name"
          hint="It also appears on the PR."
          error={isOn ? nameError : null}
          value={name}
          theme={theme}
          layout={layout}
          onType={(text) => type(`${id} name`, update({ name: text }))}
          onLeave={leave}
          input={{ maxLength: REVIEWER_NAME_LENGTH }}
        />
        <TextField
          label="Prompt"
          error={isOn && hasNoPrompt ? "Write a prompt." : null}
          value={prompt}
          theme={theme}
          layout={layout}
          onType={(text) => type(`${id} prompt`, update({ prompt: text }))}
          onLeave={leave}
          input={{ multiline: true }}
        />
        {isOn && <ReviewRules theme={theme} layout={layout} />}
        {isOn &&
          rowFields({
            row,
            providers: providers.data.entries,
            disabled: saving,
            theme,
            onChange: (chosen) => press(update({ row: chosen })),
          })}
        <View style={{ padding: 16 }}>
          <Button
            look={{ theme, layout }}
            label="Remove this reviewer"
            disabled={saving}
            onPress={() => setRemoving(id)}
          />
        </View>
      </SettingsCard>
    );
  };
  const addReviewer = () =>
    change(({ review: { custom, ...others } }) => ({
      // A phone has no `crypto.randomUUID`, and neither has a browser that opened Paseo over plain HTTP.
      review: { ...others, custom: [...custom, { id: `${Date.now()}`, isOn: false, name: "", prompt: "", row: null }] },
    }));
  const removed = review.custom.find(({ id }) => id === removing);
  const claudes = onlyClaude(providers.data.entries);
  const hasClaude = offeredProviders(claudes).length > 0;
  const reviewerCard = (id: ReviewerId) => {
    const { isOn, row } = review[id];
    const changeReviewer = (part: Partial<Settings["review"][ReviewerId]>) =>
      change((now) => ({ review: { ...now.review, [id]: { ...now.review[id], ...part } } }));
    return (
      <SettingsCard key={id} testID={`settings-row-${id}`}>
        <SettingsSwitch
          label={REVIEWER_NAMES[id]}
          hint={hasClaude ? REVIEWER_HINTS[id] : NEEDS_CLAUDE}
          value={isOn}
          disabled={saving || (!isOn && (rows.default === null || !hasClaude))}
          onValueChange={(next) =>
            changeReviewer({
              isOn: next,
              row: row ?? (next && rows.default ? startingClaudeRow(rows.default, providers.data.entries) : null),
            })
          }
        />
        {isOn &&
          rowFields({
            row,
            providers: claudes,
            disabled: saving,
            theme,
            onChange: (chosen) => changeReviewer({ row: chosen }),
          })}
      </SettingsCard>
    );
  };
  const stageCards: Record<StageId, ReactNode> = {
    refine: stageRow("refine"),
    workTheMap: (
      <>
        {stageRow("mapTicket")}
        <SettingsCard testID="settings-row-cap">
          <SettingsLine
            label="Parallel conversations"
            hint="How many ticket agents that need you may work at the same time."
          >
            <Stepper
              value={parallelConversations}
              disabled={saving}
              theme={theme}
              layout={layout}
              onChange={(cap) => change(() => ({ parallelConversations: cap }))}
            />
          </SettingsLine>
        </SettingsCard>
      </>
    ),
    spec: stageRow("spec"),
    trim: stageRow("trim"),
    tickets: stageRow("tickets"),
    implement: (
      <>
        {stageRow("implement")}
        {optionalRow(IMPLEMENTER_ROW)}
      </>
    ),
    settle: stageRow("settle"),
    review: (
      <>
        {REVIEWER_IDS.map(reviewerCard)}
        {review.custom.map(customCard)}
        <Button look={{ theme, layout }} label="Add a custom reviewer" disabled={saving} onPress={addReviewer} />
        {activeReviewers(review).length > 0 && optionalRow(REVIEW_ROW)}
      </>
    ),
    pr: stageRow("pr"),
    merge: stageRow("merge"),
    rollout: stageRow("rollout"),
  };
  return (
    <>
      {saveError !== null && (
        <Problem
          title="The last change was not saved"
          reason={saveError}
          action="Reload"
          onPress={() => reload().then(leave)}
        />
      )}
      <SettingsSection title={ROW_LABELS.default}>
        <SettingsCard testID="settings-row-default">{fieldsOf("default")}</SettingsCard>
      </SettingsSection>
      {Object.entries(PHASES).map(([phase, stages]) => (
        <SettingsSection key={phase} title={phase}>
          {(Object.keys(stages) as StageId[]).map((stage) => (
            <Fragment key={stage}>{stageCards[stage]}</Fragment>
          ))}
        </SettingsSection>
      ))}
      <SettingsSection title="Skills">
        <SettingsCard testID="settings-row-skills">
          <SettingsLine
            label="Shipped with the plugin"
            hint={`mattpocock/skills at ${shipped.commit.slice(0, 7)}, ${shipped.date}`}
          />
          <TextField
            label="Directory of your own"
            hint="The full path of a checkout of mattpocock/skills, on the machine that runs Paseo. Its skills are used from the next run on. Leave it empty to use the shipped ones."
            value={skillsDirectory ?? ""}
            theme={theme}
            layout={layout}
            onType={(text) => type("skillsDirectory", (now) => ({ ...now, skillsDirectory: text }))}
            onLeave={leave}
            input={{ placeholder: "/path/to/skills", autoCapitalize: "none", autoCorrect: false }}
          />
        </SettingsCard>
      </SettingsSection>
      {removed && (
        <RemoveDialog
          name={shownName(removed)}
          theme={theme}
          layout={layout}
          onRemove={() => {
            setRemoving(null);
            change(({ review: { custom, ...others } }) => ({
              review: { ...others, custom: custom.filter(({ id }) => id !== removing) },
            }));
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

interface RemoveDialogProps extends Pick<PluginSurfaceProps, "theme" | "layout"> {
  name: string;
  onRemove(): void;
  onClose(): void;
}

function RemoveDialog({ name, theme, layout, onRemove, onClose }: RemoveDialogProps) {
  const look = { theme, layout };
  const { text } = useStyles(look);
  return (
    <Modal title={`Remove “${name}”?`} open onOpenChange={(open) => !open && onClose()}>
      <Modal.Content>
        <Text style={text}>Its name, prompt and settings are deleted. A Review that has started keeps it.</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button look={look} main label="Remove" onPress={onRemove} />
          <Button look={look} label="Cancel" onPress={onClose} />
        </View>
      </Modal.Content>
    </Modal>
  );
}

interface TextFieldProps extends Pick<PluginSurfaceProps, "theme" | "layout"> {
  label: string;
  hint?: string;
  error?: string | null;
  value: string;
  onType(text: string): void;
  onLeave(): void;
  input?: Pick<TextInputProps, "placeholder" | "autoCapitalize" | "autoCorrect" | "maxLength" | "multiline">;
}

// Paseo's own SettingsInput doesn't tell when the human is done, and half a text must not be saved.
function TextField({ label, hint, error, value, theme, layout, onType, onLeave, input }: TextFieldProps) {
  const { colors, text, field } = useStyles({ theme, layout });
  return (
    <View>
      <SettingsLine label={label} hint={hint} error={error} />
      <TextInput
        {...input}
        accessibilityLabel={label}
        placeholderTextColor={colors.foregroundMuted}
        value={value}
        onChangeText={onType}
        onBlur={onLeave}
        style={{
          ...text,
          ...field,
          ...(input?.multiline && { minHeight: 160, textAlignVertical: "top" }),
          backgroundColor: colors.surface0,
          margin: 16,
          marginTop: 0,
        }}
      />
    </View>
  );
}

function ReviewRules(look: Pick<PluginSurfaceProps, "theme" | "layout">) {
  const { card, detail } = useStyles(look);
  const load = useRpc(reviewRulesRpc);
  const { data, error } = useQuery({
    queryKey: ["review rules"],
    queryFn: () => load({}),
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <View>
      <SettingsLine
        label="The plugin adds this to the prompt"
        hint={data || error ? undefined : "Loading…"}
        error={error && !data ? reasonOf(error) : null}
      />
      {data && (
        <View style={{ ...card, padding: 12, margin: 16, marginTop: 0 }}>
          <Text style={detail} selectable>
            {data.text}
          </Text>
        </View>
      )}
    </View>
  );
}

// A card outside a section brings no space below it.
function Notice({ children }: { children: ReactNode }) {
  return (
    <View style={{ marginBottom: 24 }}>
      <SettingsCard>{children}</SettingsCard>
    </View>
  );
}

interface ProblemProps {
  title: string;
  reason: string;
  action: string;
  onPress(): Promise<unknown>;
}

function Problem({ title, reason, action, onPress }: ProblemProps) {
  return (
    <Notice>
      <SettingsAction label={title} error={reason} actionLabel={action} onPress={() => void onPress()} />
    </Notice>
  );
}

interface RowFieldsInput extends Pick<PluginSurfaceProps, "theme"> {
  row: SettingsRow | null;
  providers: Provider[];
  disabled: boolean;
  onChange(row: SettingsRow): void;
}

// A list and not a component, because Paseo's card draws its dividers between its direct children.
function rowFields({ row, providers, disabled, theme, onChange }: RowFieldsInput) {
  const pick = (field: Field) => (id: string) => onChange(choose(row, field, id, providers));
  if (!row) {
    const choices = offeredProviders(providers);
    return [
      // In the same view as below, so that a menu stays open when another device sets the row.
      <View key="provider">
        <FieldSelect
          label="Provider"
          hint={choices.length === 0 ? "Paseo has no provider that is switched on and works." : undefined}
          state={{ chosen: null, label: "Choose a provider", offered: true, choices }}
          disabled={disabled}
          onPick={pick("provider")}
        />
      </View>,
    ];
  }
  const states = readRow(row, providers);
  const warning = { color: theme.colors.statusWarning, fontSize: theme.fontSize?.sm ?? 12, padding: 16, paddingTop: 0 };
  return FIELDS.map(([field, label]) => (
    <View key={field}>
      <FieldSelect label={label} state={states[field]} disabled={disabled} onPick={pick(field)} />
      {field === "mode" && mayAskForPermission(row, providers) && (
        <Text style={warning}>This mode can stop a run to ask for permission.</Text>
      )}
    </View>
  ));
}

interface FieldSelectProps {
  label: string;
  hint?: string;
  state: FieldState;
  disabled: boolean;
  onPick(id: string): void;
}

function FieldSelect({ label, hint, state, disabled, onPick }: FieldSelectProps) {
  const { chosen, choices } = state;
  const value = chosen ?? "";
  const options = choices.map((choice) => ({ value: choice.id, label: choice.label }));
  // A choice that is not on offer needs an entry too, or the field would show its bare ID or nothing.
  if (!choices.some(({ id }) => id === chosen)) options.unshift({ value, label: state.label ?? "Provider's choice" });
  return (
    <SettingsSelect
      label={label}
      hint={hint}
      error={state.offered ? null : "No longer offered"}
      value={value}
      options={options}
      disabled={disabled || choices.length === 0}
      onValueChange={(id) => {
        if (id !== value) onPick(id);
      }}
    />
  );
}

interface StepperProps extends Pick<PluginSurfaceProps, "theme" | "layout"> {
  value: number;
  disabled: boolean;
  onChange(value: number): void;
}

// Buttons instead of a text field, so that there is never a half-typed number that cannot be saved.
function Stepper({ value, disabled, theme, layout, onChange }: StepperProps) {
  const { colors, touch, text, muted } = useStyles({ theme, layout });
  const button = (label: string, sign: string, next: number) => {
    const blocked = disabled || next < 1;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={blocked}
        onPress={() => onChange(next)}
        style={{
          width: touch,
          height: touch,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 8,
        }}
      >
        <Text style={blocked ? muted : text}>{sign}</Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {button("Fewer parallel conversations", "−", value - 1)}
      <Text style={{ ...text, minWidth: 24, textAlign: "center" }}>{value}</Text>
      {button("More parallel conversations", "+", value + 1)}
    </View>
  );
}
