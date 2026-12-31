import type { PluginServerContext } from "@getpaseo/plugin/server";
import { type Field, onlyClaude, type Provider, readRow } from "../shared/choices";
import { reasonOf } from "../shared/reason-of";
import type { Reason } from "../shared/run";
import {
  activeReviewers,
  type CustomReviewer,
  customReviewerFaults,
  ROW_LABELS,
  rowInEffect,
  type RowName,
  rowNameInEffect,
  type Settings,
  type SettingsRow,
  shownName,
} from "../shared/settings";
import { STAGE_IDS, type StageId } from "../shared/stages";
import { currentBranch, defaultBranches, findRepositoryFault } from "./git";
import type { StoredSettings } from "./parts";
import { isReviewOn } from "./settings-rows";
import { rowNamesOf } from "./stages";

type Paseo = PluginServerContext["paseo"];
type PaseoConfig = Awaited<ReturnType<Paseo["config"]["get"]>>["config"];

const FIELD_NAMES: Record<Field, string> = {
  provider: "provider",
  model: "model",
  thinking: "thinking level",
  mode: "mode",
};

// The client part waits 30 seconds for the answer to Start, and a run must not start after that.
const PROVIDERS_TAKE_MS = 20_000;

// Paseo's own tools that the handoff suffixes tell agents to use.
const TOOLS_FOR_CHILD_AGENTS = [
  "create_agent",
  "create_workspace",
  "archive_workspace",
  "send_agent_prompt",
  "archive_agent",
  "cancel_agent",
  "subscribe_agent",
];
// Paseo cuts a long result of a reviewer in the message that wakes the Review agent, which reads the rest with this.
const TOOL_FOR_LONG_RESULTS = "get_agent_activity";

const quoted = (names: string[]) => names.map((name) => `“${name}”`).join(", ");

function defaultRowReasons(settings: StoredSettings): Reason[] {
  if (settings.status === "invalid") {
    return [
      {
        title: "The settings cannot be read",
        detail: `So no agent has a provider. The reason: ${settings.error}`,
        inSettings: true,
      },
    ];
  }
  if (settings.values.rows.default) return [];
  return [
    {
      title: "The Default row is not set",
      detail: "Every stage without a row of its own uses it. Choose its provider.",
      inSettings: true,
    },
  ];
}

// The rows whose values the agents of these stages get. `null` while the Default row is not set.
function usedRows(settings: StoredSettings, stages: readonly StageId[]): Map<RowName, SettingsRow | null> {
  const rows = settings.status === "ready" ? settings.values.rows : null;
  const all = stages.map(rowNamesOf).flatMap(({ agent, children }) => [agent, children]);
  const names = all.map((name) => (rows ? rowNameInEffect(rows, name) : name));
  return new Map(names.map((name) => [name, rows?.[name] ?? null]));
}

// `label` is what the settings screen calls the row.
function rowReasons(label: string, row: SettingsRow, providers: Provider[]): Reason[] {
  const states = readRow(row, providers);
  const fields = Object.keys(FIELD_NAMES) as Field[];
  return fields
    .filter((field) => !states[field].offered)
    .map((field) => ({
      title: `${label}: this ${FIELD_NAMES[field]} is no longer offered`,
      detail: `The ${label} row is set to “${states[field].label}”. Choose another ${FIELD_NAMES[field]}.`,
      inSettings: true,
    }));
}

// What is wrong with a custom reviewer beside its row. Its name can be missing.
function customReasons(review: Settings["review"], reviewer: Pick<CustomReviewer, "name" | "prompt">): Reason[] {
  const { hasNoName, sharedName, hasNoPrompt } = customReviewerFaults(review, reviewer);
  const reasons: Omit<Reason, "inSettings">[] = [];
  if (hasNoName) reasons.push({ title: "A custom reviewer has no name", detail: "Give it one, or switch it off." });
  if (sharedName !== null) {
    reasons.push({
      title: `Two reviewers are called “${sharedName}”`,
      detail: "Give the custom one another name, or switch it off.",
    });
  }
  if (hasNoPrompt) {
    reasons.push({
      title: `The reviewer “${shownName(reviewer)}” has no prompt`,
      detail: "Write one, or switch it off.",
    });
  }
  return reasons.map((reason) => ({ ...reason, inSettings: true }));
}

// `name` stands in place of a settings row's label.
function reviewerRowReasons(name: string, row: SettingsRow | null, providers: Provider[]): Reason[] {
  if (row) return rowReasons(name, row, providers);
  return [
    {
      title: `${name}: this provider is no longer offered`,
      detail: `The ${name} row is not set. Choose a provider.`,
      inSettings: true,
    },
  ];
}

// Why the reviewers that are on cannot work, or cannot get the settings of their rows.
function reviewerReasons(settings: StoredSettings, providers: Provider[]): Reason[] {
  if (settings.status !== "ready") return [];
  const { review } = settings.values;
  const claudes = onlyClaude(providers);
  const reasons = activeReviewers(review).flatMap((reviewer) =>
    reviewer.kind === "custom"
      ? [...customReasons(review, reviewer), ...reviewerRowReasons(shownName(reviewer), reviewer.row, providers)]
      : reviewerRowReasons(reviewer.name, reviewer.row, claudes),
  );
  // Two reviewers can have the same fault in the same words.
  return [...new Map(reasons.map((reason) => [`${reason.title} ${reason.detail}`, reason])).values()];
}

const NO_REVIEWER: Reason = {
  title: "No reviewer is on",
  detail: "Switch one on and press Continue, or set the result of Review by hand to go on without it.",
  inSettings: true,
};

// For one stage, just before it starts: why its agent or its child agents cannot get the settings of their rows, or
// why Review has nobody to review.
export async function findRowFaults(paseo: Paseo, settings: StoredSettings, stage: StageId): Promise<Reason[]> {
  const used = usedRows(settings, [stage]);
  if ([...used.values()].includes(null)) return defaultRowReasons(settings);
  try {
    // As long as Paseo itself does. Right after a restart, a single provider can take half a minute, and nobody waits here.
    const { entries } = await paseo.providers.waitForReady();
    return [
      ...[...used].flatMap(([name, row]) => (row ? rowReasons(ROW_LABELS[name], row, entries) : [])),
      ...(stage === "review" ? reviewerReasons(settings, entries) : []),
      ...(stage === "review" && !isReviewOn(settings) ? [NO_REVIEWER] : []),
    ];
  } catch (error) {
    const detail = reasonOf(error);
    return [{ title: "The settings could not be checked", detail, inSettings: false }];
  }
}

function toolReasons(
  { tools, providers: configs }: PaseoConfig,
  used: string[],
  // Of the Review agent. None while no reviewer is on.
  reviewProvider: string | undefined,
  providers: Provider[],
): Reason[] {
  if (tools?.enabled === false) {
    return [
      {
        title: "Paseo gives agents no tools",
        detail:
          "The agents of a run need them to ask you and to report. Switch on “Enable tools” in Paseo's own settings, under “Tools & prompts”.",
        inSettings: false,
      },
    ];
  }
  const reasons: Reason[] = [];
  if (tools?.groups?.orchestration === false) {
    reasons.push({
      title: "Agents cannot start other agents",
      detail:
        "The agents of a run need Paseo's tools for that. Open “Enable tools” in Paseo's own settings, under “Tools & prompts”, and switch on “Orchestration”.",
      inSettings: false,
    });
  }
  for (const id of used) {
    const { enabled, disabledTools = [] } = configs[id]?.paseoTools ?? {};
    const label = providers.find(({ provider }) => provider === id)?.label ?? id;
    // Paseo's screens don't show these switches.
    const place = `at agents.providers.${id}.paseoTools in Paseo's config.json, and run “paseo daemon reload”.`;
    const missing = disabledTools.filter(
      (tool) =>
        TOOLS_FOR_CHILD_AGENTS.includes(tool) ||
        (tool === TOOL_FOR_LONG_RESULTS && id === reviewProvider) ||
        tool.startsWith("deliverer_"),
    );
    if (enabled === false) {
      reasons.push({
        title: `Paseo's tools are off for ${label}`,
        detail: `The agents of a run need them to ask you and to report. Set “enabled” to true ${place}`,
        inSettings: false,
      });
    } else if (missing.length > 0) {
      reasons.push({
        title: `Some of Paseo's tools are off for ${label}`,
        detail: `The agents of a run need what is switched off. Remove ${quoted(missing)} from “disabledTools” ${place}`,
        inSettings: false,
      });
    }
  }
  return reasons;
}

interface BranchCheck {
  // The one that was checked, if any is checked out.
  branch: string | null;
  // Those of the repository. None without a branch.
  defaults: string[];
  // Without that of `defaultBranchReasons`, because the branch can get another name until the run starts.
  reasons: Reason[];
}

const refuse = (title: string, why: string): Reason[] => [
  {
    title,
    detail: `${why} Create a new workspace with the isolation “New worktree”, and start the run there.`,
    inSettings: false,
  },
];

export function defaultBranchReasons(branch: string | null, defaults: string[]): Reason[] {
  if (branch === null || !defaults.includes(branch)) return [];
  return refuse(
    "This workspace is on the default branch",
    `A run commits to the branch that is checked out, which is “${branch}” here.`,
  );
}

async function checkBranch(paseo: Paseo, workspaceId: string): Promise<BranchCheck> {
  const workspace = paseo.workspaces.ref(workspaceId);
  await workspace.refresh();
  const { directory } = workspace;
  if (directory === null) throw new Error("Paseo does not know the folder of this workspace");

  const none = { branch: null, defaults: [] };
  const why = "A run commits its work to a branch of its own.";
  const fault = await findRepositoryFault(directory);
  if (fault?.isNone) return { ...none, reasons: refuse("This folder is not a Git repository", why) };
  if (fault) {
    // A new worktree doesn't help: Git refuses that for the same reason.
    const reason = { title: "Git cannot work in this folder", detail: fault.failure, inSettings: false };
    return { ...none, reasons: [reason] };
  }
  const branch = await currentBranch(directory);
  if (!branch) return { ...none, reasons: refuse("No branch is checked out here", why) };
  return { branch, defaults: await defaultBranches(directory, { isFresh: true }), reasons: [] };
}

// Everything that stands in the way of a run and takes a moment to find out, in the order the human reads it, and the
// branch that this is true for.
export async function findReasons(
  paseo: Paseo,
  workspaceId: string,
  settings: StoredSettings,
  skillReasons: Reason[],
): Promise<BranchCheck> {
  const [{ entries: providers }, { config }, { branch, defaults, reasons }] = await Promise.all([
    paseo.providers.waitForReady({ timeoutMs: PROVIDERS_TAKE_MS }),
    paseo.config.get(),
    checkBranch(paseo, workspaceId),
  ]);
  const stages = STAGE_IDS.filter((stage) => stage !== "review" || isReviewOn(settings));
  const used = usedRows(settings, stages);
  const reviewRow =
    settings.status === "ready" && stages.includes("review") ? rowInEffect(settings.values.rows, "review") : null;
  const usedProviders = new Set([...used.values()].flatMap((row) => row?.provider ?? []));
  const all = [
    ...defaultRowReasons(settings),
    ...[...used].flatMap(([name, row]) => (row ? rowReasons(ROW_LABELS[name], row, providers) : [])),
    ...reviewerReasons(settings, providers),
    ...toolReasons(config, [...usedProviders], reviewRow?.provider, providers),
    ...skillReasons,
    ...reasons,
  ];
  return { branch, defaults, reasons: all };
}
