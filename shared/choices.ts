import type { SettingsRow } from "./settings";

export interface Choice {
  id: string;
  label: string;
}

interface Model extends Choice {
  aliases?: string[];
  isSelectable?: boolean;
  isDefault?: boolean;
  thinkingOptions?: (Choice & { isDefault?: boolean })[];
  defaultThinkingOptionId?: string;
}

interface Mode extends Choice {
  isUnattended?: boolean;
}

// What Paseo says about a provider, as far as a settings row needs it.
export interface Provider {
  provider: string;
  label?: string;
  status: string;
  enabled: boolean;
  models?: Model[];
  modes?: Mode[];
  defaultModeId?: string | null;
}

export type Field = keyof SettingsRow;

export interface FieldState {
  // `null` is "Provider's choice".
  chosen: string | null;
  label: string | null;
  offered: boolean;
  choices: Choice[];
}

const selectable = (provider?: Provider) =>
  (provider?.models ?? []).filter(({ isSelectable }) => isSelectable !== false);

const findProvider = (providers: Provider[], id: string | undefined) =>
  providers.find(({ provider, enabled, status }) => provider === id && enabled && status === "ready");

// Paseo keeps running a model under an old name, and one that it no longer offers for new choices.
const findModel = (provider: Provider | undefined, id: string | null) =>
  provider?.models?.find((model) => model.id === id || model.aliases?.includes(id ?? ""));

function defaultThinking(model: Model | undefined): string | null {
  const levels = model?.thinkingOptions ?? [];
  return model?.defaultThinkingOptionId ?? levels.find(({ isDefault }) => isDefault)?.id ?? levels[0]?.id ?? null;
}

// Paseo marks only Bypass as unattended for Claude, which is unproven here. Auto never asked for permission where it
// was tried.
const isClaudeAuto = (provider: string, mode: string) => provider === "claude" && mode === "auto";

function defaultMode({ provider, modes = [], defaultModeId }: Provider): string | null {
  const mode =
    modes.find(({ id }) => isClaudeAuto(provider, id)) ??
    modes.find(({ isUnattended }) => isUnattended) ??
    modes.find(({ id }) => id === defaultModeId) ??
    modes[0];
  return mode?.id ?? null;
}

export function offeredProviders(providers: Provider[]): Choice[] {
  return providers
    .filter(({ provider }) => findProvider(providers, provider))
    .map(({ provider, label }) => ({ id: provider, label: label ?? provider }));
}

// The row after a choice, with what depends on that choice filled in. Without a row, the choice is its provider.
export function choose(row: SettingsRow | null, field: Field, id: string, providers: Provider[]): SettingsRow {
  if (row && (field === "thinking" || field === "mode")) return { ...row, [field]: id };
  if (row && field === "model") {
    return { ...row, model: id, thinking: defaultThinking(findModel(findProvider(providers, row.provider), id)) };
  }
  const provider = findProvider(providers, id);
  const models = selectable(provider);
  const model = models.find(({ isDefault }) => isDefault) ?? models[0];
  return {
    provider: id,
    model: model?.id ?? null,
    thinking: defaultThinking(model),
    mode: provider ? defaultMode(provider) : null,
  };
}

// Each field with what can be chosen instead. Without its provider or model a field cannot be judged, so only the choice
// that is gone counts as not offered.
export function readRow(row: SettingsRow, providers: Provider[]): Record<Field, FieldState> {
  const provider = findProvider(providers, row.provider);
  const model = findModel(provider, row.model);
  const thinking = model?.thinkingOptions ?? [];
  const modes = provider?.modes ?? [];
  const field = (chosen: string | null, found: Choice | undefined, judged: boolean, choices: Choice[]): FieldState => ({
    chosen,
    label: found?.label ?? chosen,
    offered: !judged || chosen === null || found !== undefined,
    choices,
  });
  return {
    provider: {
      chosen: row.provider,
      label: providers.find((entry) => entry.provider === row.provider)?.label ?? row.provider,
      offered: provider !== undefined,
      choices: offeredProviders(providers),
    },
    model: field(row.model, model, provider !== undefined, selectable(provider)),
    thinking: field(
      row.thinking,
      thinking.find(({ id }) => id === row.thinking),
      model !== undefined,
      thinking,
    ),
    mode: field(
      row.mode,
      modes.find(({ id }) => id === row.mode),
      provider !== undefined,
      modes,
    ),
  };
}

export function mayAskForPermission(row: SettingsRow, providers: Provider[]): boolean {
  const mode = findProvider(providers, row.provider)?.modes?.find(({ id }) => id === row.mode);
  return mode !== undefined && !mode.isUnattended && !isClaudeAuto(row.provider, mode.id);
}
