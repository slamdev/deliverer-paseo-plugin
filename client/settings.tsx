import { type PluginSurfaceProps, usePaseo, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsRow as SettingsLine,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  TextInput,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Pressable, Text, View } from "react-native";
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
import {
  activeReviewers,
  REVIEWER_IDS,
  REVIEWER_NAMES,
  type ReviewerId,
  ROW_LABELS,
  type RowName,
  rowInEffect,
  type Settings,
  settingsDocument,
  type SettingsRow,
} from "../shared/settings";
import shipped from "../shared/tried-commit.generated.json";
import { useStyles } from "./look";

const FIELDS: [Field, string][] = [
  ["provider", "Provider"],
  ["model", "Model"],
  ["thinking", "Thinking"],
  ["mode", "Mode"],
];

const SAME_AS_DEFAULT = "Same as Default";
const REVIEWS = "Applies to the agent that checks the findings, not to the reviewers.";
const IMPLEMENTS =
  "Applies to every child agent under Implement, Settle and Ship, and to those that fix what Review finds.";

interface OptionalRow {
  name: RowName;
  // What it says while it is off and while it is on.
  off: string;
  on?: string;
}

const OPTIONAL_ROWS: OptionalRow[] = [
  { name: "refine", off: SAME_AS_DEFAULT },
  { name: "mapTicket", off: SAME_AS_DEFAULT },
  { name: "spec", off: SAME_AS_DEFAULT },
  { name: "trim", off: SAME_AS_DEFAULT },
  { name: "tickets", off: SAME_AS_DEFAULT },
  { name: "implement", off: SAME_AS_DEFAULT },
  { name: "settle", off: SAME_AS_DEFAULT },
  { name: "pr", off: SAME_AS_DEFAULT },
  { name: "ship", off: SAME_AS_DEFAULT },
  { name: "implementer", off: `Same as Implement. ${IMPLEMENTS}`, on: IMPLEMENTS },
];
const REVIEW_ROW: OptionalRow = { name: "review", off: `${SAME_AS_DEFAULT}. ${REVIEWS}`, on: REVIEWS };

const REVIEWER_HINTS: Record<ReviewerId, string> = {
  codeReview:
    "Claude's /code-review looks at the draft PR after Settle, and what it finds is fixed. The thinking level is also the effort of the command.",
  securityReview: "Claude's /security-review looks at the draft PR after Settle, and what it finds is fixed.",
};
const NEEDS_CLAUDE = "Needs Claude, and Paseo has no Claude provider that is switched on and works.";

export function SettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const paseo = usePaseo();
  const settings = useSettings(settingsDocument);
  const providers = useQuery({
    queryKey: ["providers"],
    queryFn: () => paseo.providers.waitForReady(),
    // By default React Query keeps the screen loading for seconds before it shows an error.
    retry: false,
    refetchOnWindowFocus: false,
    // Paseo can run on this machine or in a private network, so being offline does not matter.
    networkMode: "always",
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
  if (providers.error && !providers.isFetching) {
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

  const { values, revision, saving, saveError, save, reload } = settings;
  const { rows, review, parallelConversations, skillsDirectory } = values;
  // Every save carries the whole document, so a second one must not start from what the first replaces.
  const change = (part: Partial<Settings>) => save({ ...values, ...part }, revision);
  const fieldsOf = (name: RowName) =>
    rowFields({
      row: rows[name],
      providers: providers.data.entries,
      disabled: saving,
      theme,
      onChange: (row) => void change({ rows: { ...rows, [name]: row } }),
    });
  const optionalRow = ({ name, off, on }: OptionalRow) => (
    <SettingsCard key={name} testID={`settings-row-${name}`}>
      <SettingsSwitch
        label={ROW_LABELS[name]}
        hint={rows[name] ? on : off}
        value={rows[name] !== null}
        disabled={saving || rows.default === null}
        onValueChange={(isOn) => void change({ rows: { ...rows, [name]: isOn ? rowInEffect(rows, name) : null } })}
      />
      {rows[name] && fieldsOf(name)}
    </SettingsCard>
  );
  const claudes = onlyClaude(providers.data.entries);
  const hasClaude = offeredProviders(claudes).length > 0;
  const reviewerCard = (id: ReviewerId) => {
    const { isOn, row } = review[id];
    const changeReviewer = (part: Partial<Settings["review"][ReviewerId]>) =>
      void change({ review: { ...review, [id]: { ...review[id], ...part } } });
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
  return (
    <>
      {saveError !== null && (
        <Problem title="The last change was not saved" reason={saveError} action="Reload" onPress={reload} />
      )}
      <SettingsSection title={ROW_LABELS.default}>
        <SettingsCard testID="settings-row-default">{fieldsOf("default")}</SettingsCard>
      </SettingsSection>
      <SettingsSection title="Stages and implementers">{OPTIONAL_ROWS.map(optionalRow)}</SettingsSection>
      <SettingsSection title="Review">
        {REVIEWER_IDS.map(reviewerCard)}
        {activeReviewers(review).length > 0 && optionalRow(REVIEW_ROW)}
      </SettingsSection>
      <SettingsSection title="Map">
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
              onChange={(cap) => void change({ parallelConversations: cap })}
            />
          </SettingsLine>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Skills">
        <SettingsCard testID="settings-row-skills">
          <SettingsLine
            label="Shipped with the plugin"
            hint={`mattpocock/skills at ${shipped.commit.slice(0, 7)}, ${shipped.date}`}
          />
          <SkillsDirectory
            directory={skillsDirectory}
            disabled={saving}
            theme={theme}
            layout={layout}
            onChange={(directory) => change({ skillsDirectory: directory })}
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

interface SkillsDirectoryProps extends Pick<PluginSurfaceProps, "theme" | "layout"> {
  directory: string | null;
  disabled: boolean;
  onChange(directory: string | null): Promise<unknown>;
}

// Paseo's own SettingsInput doesn't tell when the human is done, and half a path must not be saved.
function SkillsDirectory({ directory, disabled, theme, layout, onChange }: SkillsDirectoryProps) {
  const { colors, text, field } = useStyles({ theme, layout });
  // What is typed and not saved yet.
  const [typed, setTyped] = useState<string | null>(null);
  const label = "Directory of your own";
  async function save() {
    const next = typed?.trim() || null;
    if (typed !== null && next !== directory) await onChange(next);
    setTyped(null);
  }
  return (
    <View>
      <SettingsLine
        label={label}
        hint="The full path of a checkout of mattpocock/skills, on the machine that runs Paseo. Its skills are used from the next run on. Leave it empty to use the shipped ones."
      />
      <TextInput
        accessibilityLabel={label}
        placeholder="/path/to/skills"
        placeholderTextColor={colors.foregroundMuted}
        value={typed ?? directory ?? ""}
        editable={!disabled}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setTyped}
        onBlur={() => void save()}
        style={{ ...text, ...field, backgroundColor: colors.surface0, margin: 16, marginTop: 0 }}
      />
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
