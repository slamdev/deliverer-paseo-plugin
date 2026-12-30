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
  // The built-in provider that a provider of the human's own is made from.
  extends?: string;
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

// Also of a provider that is switched off since.
export const labelOfModel = (providers: Provider[], providerId: string, id: string): string =>
  findModel(
    providers.find(({ provider }) => provider === providerId),
    id,
  )?.label ?? id;

function defaultThinking(model: Model | undefined): string | null {
  const levels = model?.thinkingOptions ?? [];
  return model?.defaultThinkingOptionId ?? levels.find(({ isDefault }) => isDefault)?.id ?? levels[0]?.id ?? null;
}

// By its type, so that a second account counts too. Paseo lets a provider extend only a built-in one, so one look is
// enough.
const isClaude = ({ provider, extends: base }: Pick<Provider, "provider" | "extends">) =>
  provider === "claude" || base === "claude";

// Paseo marks only Bypass as unattended for Claude, which is unproven here. Auto never asked for permission where it
// was tried.
const isClaudeAuto = (provider: Provider, mode: string) => isClaude(provider) && mode === "auto";

function defaultMode(provider: Provider): string | null {
  const { modes = [], defaultModeId } = provider;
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

// The way out for a field whose choice is gone and that has nothing else to choose from. `choose` takes its empty id
// for `null`.
const PROVIDERS_CHOICE: Choice = { id: "", label: "Provider's choice" };

// The row after a choice, with what depends on that choice filled in. Without a row, the choice is its provider.
export function choose(row: SettingsRow | null, field: Field, id: string, providers: Provider[]): SettingsRow {
  if (row && (field === "thinking" || field === "mode")) return { ...row, [field]: id || null };
  if (row && field === "model") {
    const model = findModel(findProvider(providers, row.provider), id);
    return { ...row, model: id || null, thinking: defaultThinking(model) };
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
  const field = (chosen: string | null, found: Choice | undefined, judged: boolean, choices: Choice[]): FieldState => {
    const offered = !judged || chosen === null || found !== undefined;
    return {
      chosen,
      label: found?.label ?? chosen,
      offered,
      choices: offered || choices.length > 0 ? choices : [PROVIDERS_CHOICE],
    };
  };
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
  const provider = findProvider(providers, row.provider);
  const mode = provider?.modes?.find(({ id }) => id === row.mode);
  return provider !== undefined && mode !== undefined && !mode.isUnattended && !isClaudeAuto(provider, mode.id);
}

// Claude's two reviewers choose from these. Any other provider counts as switched off for them, and keeps its label.
export const onlyClaude = (providers: Provider[]): Provider[] =>
  providers.map((provider) => (isClaude(provider) ? provider : { ...provider, enabled: false }));

// What the row of one of Claude's two reviewers starts with. `null` if that needs a Claude provider and none works.
export function startingClaudeRow(byDefault: SettingsRow, providers: Provider[]): SettingsRow | null {
  const { provider: id } = byDefault;
  // One that is gone from Paseo's list has nothing but its ID.
  if (isClaude(providers.find(({ provider }) => provider === id) ?? { provider: id })) return byDefault;
  const [first] = offeredProviders(onlyClaude(providers));
  return first ? choose(null, "provider", first.id, providers) : null;
}
