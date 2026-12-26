import type { PluginServerContext, PluginSettings } from "@getpaseo/plugin/server";
import { type Field, type Provider, readRow } from "../shared/choices";
import type { Reason } from "../shared/run";
import { ROW_LABELS, type RowName, rowNameInEffect, type settingsDocument, type SettingsRow } from "../shared/settings";
import { type Route, ROUTES, type StageId } from "../shared/stages";
import { currentBranch, git } from "./git";

type Paseo = PluginServerContext["paseo"];
type StoredSettings = Awaited<ReturnType<PluginSettings<typeof settingsDocument.schema>["read"]>>;
type PaseoConfig = Awaited<ReturnType<Paseo["config"]["get"]>>["config"];

// The settings rows of all agents that a stage can start.
const ROWS: Record<StageId, RowName[]> = {
  refine: ["refine"],
  chart: ["chart"],
  workTheMap: ["mapTicket"],
  spec: ["spec"],
  tickets: ["tickets"],
  implement: ["implement", "implementer"],
  pr: ["pr"],
};

const FIELD_NAMES: Record<Field, string> = {
  provider: "provider",
  model: "model",
  thinking: "thinking level",
  mode: "mode",
};

// Paseo's own tools that the handoff suffixes tell agents to use.
const TOOLS_FOR_CHILD_AGENTS = ["create_agent", "create_workspace", "send_agent_prompt"];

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
  const names = stages.flatMap((stage) => ROWS[stage]).map((name) => (rows ? rowNameInEffect(rows, name) : name));
  return new Map(names.map((name) => [name, rows?.[name] ?? null]));
}

function rowReasons(name: RowName, row: SettingsRow, providers: Provider[]): Reason[] {
  const states = readRow(row, providers);
  const fields = Object.keys(FIELD_NAMES) as Field[];
  return fields
    .filter((field) => !states[field].offered)
    .map((field) => ({
      title: `${ROW_LABELS[name]}: this ${FIELD_NAMES[field]} is no longer offered`,
      detail: `The ${ROW_LABELS[name]} row is set to “${states[field].label}”. Choose another ${FIELD_NAMES[field]}.`,
      inSettings: true,
    }));
}

// For one stage, just before it starts: why its agent or its child agents cannot get the settings of their rows.
export async function findRowFaults(paseo: Paseo, settings: StoredSettings, stage: StageId): Promise<Reason[]> {
  const used = usedRows(settings, [stage]);
  if ([...used.values()].includes(null)) return defaultRowReasons(settings);
  try {
    const { entries } = await paseo.providers.waitForReady();
    return [...used].flatMap(([name, row]) => (row ? rowReasons(name, row, entries) : []));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return [{ title: "The settings could not be checked", detail, inSettings: false }];
  }
}

function toolReasons({ tools, providers: configs }: PaseoConfig, used: string[], providers: Provider[]): Reason[] {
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
      (tool) => TOOLS_FOR_CHILD_AGENTS.includes(tool) || tool.startsWith("deliverer_"),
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

async function defaultBranches(directory: string): Promise<string[]> {
  const remotes = (await git(directory, "remote"))?.split("\n") ?? [];
  const remote = remotes.includes("origin") ? "origin" : remotes[0];
  if (remote) {
    const head = `refs/remotes/${remote}/`;
    const noted = await git(directory, "symbolic-ref", "--quiet", `${head}HEAD`);
    if (noted) return [noted.slice(head.length)];
    const asked = await git(directory, "ls-remote", "--symref", remote, "HEAD");
    const [, branch] = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(asked ?? "") ?? [];
    if (branch) return [branch];
  }
  return ["main", "master"];
}

async function branchReasons(paseo: Paseo, workspaceId: string): Promise<Reason[]> {
  const workspace = paseo.workspaces.ref(workspaceId);
  await workspace.refresh();
  const { directory } = workspace;
  if (directory === null) throw new Error("Paseo does not know the folder of this workspace");

  const refuse = (title: string, why: string): Reason[] => [
    {
      title,
      detail: `${why} Create a new workspace with the isolation “New worktree”, and start the run there.`,
      inSettings: false,
    },
  ];
  const why = "A run commits its work to a branch of its own.";
  if ((await git(directory, "rev-parse", "--git-dir")) === null) {
    return refuse("This folder is not a Git repository", why);
  }
  const branch = await currentBranch(directory);
  if (!branch) return refuse("No branch is checked out here", why);
  if (!(await defaultBranches(directory)).includes(branch)) return [];
  return refuse(
    "This workspace is on the default branch",
    `A run commits to the branch that is checked out, which is “${branch}” here.`,
  );
}

// Everything that stands in the way of a run, in the order the human reads it.
export async function findReasons(
  paseo: Paseo,
  workspaceId: string,
  route: Route,
  settings: StoredSettings,
  skillReasons: Reason[],
): Promise<Reason[]> {
  const [{ entries: providers }, { config }, branch] = await Promise.all([
    // The client part waits 30 seconds for its answer, and a run must not start after that.
    paseo.providers.waitForReady({ timeoutMs: 20_000 }),
    paseo.config.get(),
    branchReasons(paseo, workspaceId),
  ]);
  const used = usedRows(settings, ROUTES[route]);
  const usedProviders = new Set([...used.values()].flatMap((row) => row?.provider ?? []));
  return [
    ...defaultRowReasons(settings),
    ...[...used].flatMap(([name, row]) => (row ? rowReasons(name, row, providers) : [])),
    ...toolReasons(config, [...usedProviders], providers),
    ...skillReasons,
    ...branch,
  ];
}
