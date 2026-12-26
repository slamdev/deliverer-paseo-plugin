import { type PluginSurfaceProps, usePaseo, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsRow as SettingsLine,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import {
  choose,
  type Field,
  type FieldState,
  mayAskForPermission,
  offeredProviders,
  type Provider,
  readRow,
} from "../shared/choices";
import { type RowName, rowInEffect, type Settings, settingsDocument, type SettingsRow } from "../shared/settings";

const FIELDS: [Field, string][] = [
  ["provider", "Provider"],
  ["model", "Model"],
  ["thinking", "Thinking"],
  ["mode", "Mode"],
];

const SAME_AS_DEFAULT = "Same as Default";
const OPTIONAL_ROWS: { name: RowName; label: string; off: string; on?: string }[] = [
  { name: "refine", label: "Refine", off: SAME_AS_DEFAULT },
  { name: "chart", label: "Chart", off: SAME_AS_DEFAULT },
  { name: "mapTicket", label: "Map ticket", off: SAME_AS_DEFAULT },
  { name: "spec", label: "Spec", off: SAME_AS_DEFAULT },
  { name: "tickets", label: "Tickets", off: SAME_AS_DEFAULT },
  { name: "implement", label: "Implement", off: SAME_AS_DEFAULT },
  { name: "pr", label: "PR", off: SAME_AS_DEFAULT },
  {
    name: "implementer",
    label: "Implementer",
    off: "Same as Implement. Applies to every child agent under Implement.",
    on: "Applies to every child agent under Implement.",
  },
];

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
  const { rows, parallelConversations } = values;
  // Every save carries the whole document, so a second one must not start from what the first replaces.
  const change = (part: Partial<Settings>) => void save({ ...values, ...part }, revision);
  const fieldsOf = (name: RowName) =>
    rowFields({
      row: rows[name],
      providers: providers.data.entries,
      disabled: saving,
      theme,
      onChange: (row) => change({ rows: { ...rows, [name]: row } }),
    });
  return (
    <>
      {saveError !== null && (
        <Problem title="The last change was not saved" reason={saveError} action="Reload" onPress={reload} />
      )}
      <SettingsSection title="Default">
        <SettingsCard testID="settings-row-default">{fieldsOf("default")}</SettingsCard>
      </SettingsSection>
      <SettingsSection title="Stages and implementers">
        {OPTIONAL_ROWS.map(({ name, label, off, on }) => (
          <SettingsCard key={name} testID={`settings-row-${name}`}>
            <SettingsSwitch
              label={label}
              hint={rows[name] ? on : off}
              value={rows[name] !== null}
              disabled={saving || rows.default === null}
              onValueChange={(isOn) => change({ rows: { ...rows, [name]: isOn ? rowInEffect(rows, name) : null } })}
            />
            {rows[name] && fieldsOf(name)}
          </SettingsCard>
        ))}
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
              onChange={(cap) => change({ parallelConversations: cap })}
            />
          </SettingsLine>
        </SettingsCard>
      </SettingsSection>
    </>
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
  const styles = useMemo(() => {
    const size = layout.compact ? 44 : 32;
    const text = { color: theme.colors.foreground, fontSize: theme.fontSize?.base ?? 14 };
    return {
      stepper: { flexDirection: "row", alignItems: "center", gap: 8 },
      button: {
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
      },
      text,
      muted: { ...text, color: theme.colors.foregroundMuted },
      value: { ...text, minWidth: 24, textAlign: "center" },
    } as const;
  }, [theme, layout.compact]);
  const button = (label: string, sign: string, next: number) => {
    const blocked = disabled || next < 1;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={blocked}
        onPress={() => onChange(next)}
        style={styles.button}
      >
        <Text style={blocked ? styles.muted : styles.text}>{sign}</Text>
      </Pressable>
    );
  };
  return (
    <View style={styles.stepper}>
      {button("Fewer parallel conversations", "−", value - 1)}
      <Text style={styles.value}>{value}</Text>
      {button("More parallel conversations", "+", value + 1)}
    </View>
  );
}
