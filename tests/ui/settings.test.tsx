import type { PluginPaseoApi, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { onlineManager } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { type ComponentType, useState } from "react";
import { Pressable, Text } from "react-native";
import { expect, onTestFinished, test, vi } from "vitest";
import { SettingsScreen } from "../../client/settings";
import bundled from "../../server/skills.generated.json";
import { runSubscription } from "../../shared/run";
import { settingsDocument } from "../../shared/settings";
import { loadClientPart } from "./client-part";
import { agent } from "./made-up-run";
import { toast } from "./paseo-ui";
import { OpenPanel, renderInPaseo, surfaceProps } from "./render";
import { Subscriptions } from "./subscriptions";

type Snapshot = Awaited<ReturnType<PluginPaseoApi["providers"]["waitForReady"]>>;
type Entry = Snapshot["entries"][number];

const thinking = (...ids: string[]) => ids.map((id) => ({ id, label: id[0]?.toUpperCase() + id.slice(1) }));

const claude: Entry = {
  provider: "claude",
  label: "Claude",
  status: "ready",
  enabled: true,
  models: [
    {
      provider: "claude",
      id: "claude-haiku",
      label: "Haiku",
      thinkingOptions: thinking("off", "low"),
      defaultThinkingOptionId: "off",
    },
    {
      provider: "claude",
      id: "claude-opus",
      label: "Opus",
      isDefault: true,
      thinkingOptions: thinking("low", "medium", "high"),
      defaultThinkingOptionId: "medium",
    },
    { provider: "claude", id: "claude-old", label: "Old one" },
    { provider: "claude", id: "claude-hidden", label: "Hidden one", isSelectable: false },
  ],
  modes: [
    { id: "default", label: "Always Ask" },
    { id: "auto", label: "Auto mode" },
    { id: "bypassPermissions", label: "Bypass", isUnattended: true },
  ],
  defaultModeId: "default",
};
// A second account, which Paseo runs as Claude under an ID of its own.
const claudeAtWork: Entry = { ...claude, provider: "claude-work", label: "Claude at work", extends: "claude" };
const codex: Entry = {
  provider: "codex",
  label: "Codex",
  status: "ready",
  enabled: true,
  models: [{ provider: "codex", id: "gpt", label: "GPT", isDefault: true }],
  modes: [
    { id: "auto", label: "Default Permissions" },
    { id: "full-access", label: "Full Access", isUnattended: true },
  ],
  defaultModeId: "auto",
};
// Has modes, but none that Paseo marks as unattended.
const asking: Entry = {
  provider: "asking",
  label: "Asking",
  status: "ready",
  enabled: true,
  models: [],
  modes: [
    { id: "plan", label: "Plan" },
    { id: "build", label: "Build" },
  ],
  defaultModeId: "build",
};
const plain: Entry = { provider: "plain", label: "Plain", status: "ready", enabled: true, models: [], modes: [] };
const off: Entry = { provider: "off", label: "Switched off", status: "unavailable", enabled: false };

const mayStop = "This mode can stop a run to ask for permission.";

const onClaude = { provider: "claude", model: "claude-opus", thinking: "medium", mode: "auto" };

function offering(...entries: Entry[]) {
  return { providers: { waitForReady: async () => ({ entries, generatedAt: "", requestId: "" }) as Snapshot } };
}

const RULES = "## Rules for this review\n\n- **Change nothing**: no file, no commit and no branch.";

// Keeps the settings as Paseo's own store does: defaults for what is missing, and a revision that every save changes.
// `rules` is what the plugin's server part answers when it is asked for the rules of a custom reviewer.
function store(stored: unknown = {}, rules: () => Promise<unknown> = async () => ({ text: RULES })) {
  let values = settingsDocument.schema.parse(stored);
  let revision = 0;
  return {
    get values() {
      return values;
    },
    answer: vi.fn(async (method: string, input: unknown): Promise<unknown> => {
      if (method === "review.rules") return rules();
      if (method === "settings.settings.write") {
        const change = input as { revision: string; values: unknown };
        if (change.revision !== String(revision)) return { status: "conflict", error: "Changed elsewhere" };
        values = settingsDocument.schema.parse(change.values);
        revision += 1;
        return { status: "saved", values, revision: String(revision) };
      }
      return { status: "ready", values, revision: String(revision) };
    }),
  };
}

const row = async (name: string) => within(await screen.findByTestId(`settings-row-${name}`));

async function choose(name: string, field: string, label: string) {
  fireEvent.click((await row(name)).getByRole("button", { name: new RegExp(`^${field}: `) }));
  fireEvent.click((await row(name)).getByRole("menuitem", { name: label }));
}

async function shows(name: string, fields: Record<string, string>) {
  for (const [field, value] of Object.entries(fields)) {
    await (await row(name)).findByRole("button", { name: `${field}: ${value}` });
  }
}

// The screen, which the human leaves and opens again.
function Leavable({ isOpenAtFirst = true }) {
  const [isOpen, setIsOpen] = useState(isOpenAtFirst);
  return (
    <>
      <Pressable role="button" onPress={() => setIsOpen(!isOpen)}>
        <Text>{isOpen ? "Leave" : "Open"}</Text>
      </Pressable>
      {isOpen && <SettingsScreen {...surfaceProps} />}
    </>
  );
}

// For Claude the mode is Auto, although Paseo marks only Bypass as unattended.
test("picking Claude fills in its default model, that model's thinking level and Auto", async () => {
  const saved = store();
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(codex, claude));

  await choose("default", "Provider", "Claude");
  await shows("default", { Provider: "Claude", Model: "Opus", Thinking: "Medium", Mode: "Auto mode" });
  expect(saved.values.rows.default).toEqual(onClaude);
});

test("picking a provider that extends Claude fills in Auto too, without the warning", async () => {
  const saved = store();
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, claudeAtWork));

  await choose("default", "Provider", "Claude at work");
  await shows("default", { Provider: "Claude at work", Model: "Opus", Thinking: "Medium", Mode: "Auto mode" });
  expect(saved.values.rows.default).toEqual({ ...onClaude, provider: "claude-work" });
  expect((await row("default")).queryByText(mayStop)).toBeNull();
});

// Until then nothing would run, so the row does not look as if something were chosen.
test("an unset Default row asks for a provider only", async () => {
  renderInPaseo(<SettingsScreen {...surfaceProps} />, store().answer, offering(claude));

  await shows("default", { Provider: "Choose a provider" });
  expect((await row("default")).getAllByRole("button")).toHaveLength(1);
});

test("picking another provider fills everything in again, with the mode Paseo marks as unattended", async () => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));

  await choose("default", "Provider", "Codex");
  await shows("default", { Provider: "Codex", Model: "GPT", Thinking: "Provider's choice", Mode: "Full Access" });
  expect(saved.values.rows.default).toEqual({ provider: "codex", model: "gpt", thinking: null, mode: "full-access" });
});

// Thinking levels belong to a model, so the old one may not exist for the new model.
test("picking another model fills in its thinking level and leaves the mode", async () => {
  const saved = store({ rows: { default: { ...onClaude, thinking: "high", mode: "bypassPermissions" } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));

  await choose("default", "Model", "Haiku");
  await shows("default", { Model: "Haiku", Thinking: "Off", Mode: "Bypass" });
  await choose("default", "Model", "Old one");
  await shows("default", { Model: "Old one", Thinking: "Provider's choice", Mode: "Bypass" });
});

test("picking a thinking level or a mode changes nothing else", async () => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));

  await choose("default", "Thinking", "High");
  await shows("default", { Thinking: "High" });
  await choose("default", "Mode", "Bypass");
  await shows("default", { Mode: "Bypass" });
  expect(saved.values.rows.default).toEqual({ ...onClaude, thinking: "high", mode: "bypassPermissions" });
});

// Paseo lists more than can be chosen: switched-off providers, and models it only keeps for old agents.
test("offers only what can be chosen", async () => {
  renderInPaseo(
    <SettingsScreen {...surfaceProps} />,
    store({ rows: { default: onClaude } }).answer,
    offering(claude, off),
  );
  const offered = async (field: string) => {
    fireEvent.click((await row("default")).getByRole("button", { name: new RegExp(`^${field}: `) }));
    const items = (await row("default")).getAllByRole("menuitem").map((item) => item.textContent);
    fireEvent.click((await row("default")).getByRole("button", { name: new RegExp(`^${field}: `) }));
    return items;
  };

  await row("default");
  expect(await offered("Provider")).toEqual(["Claude"]);
  expect(await offered("Model")).toEqual(["Haiku", "Opus", "Old one"]);
});

test.each([
  { name: "warns at a mode that is not marked unattended", mode: "default", warns: true },
  { name: "does not warn at Claude's Auto", mode: "auto", warns: false },
  { name: "does not warn at an unattended mode", mode: "bypassPermissions", warns: false },
])("$name", async ({ mode, warns }) => {
  const saved = store({ rows: { default: { ...onClaude, mode } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  expect((await row("default")).queryAllByText(mayStop)).toHaveLength(warns ? 1 : 0);
});

// Codex has a mode with the ID `auto` too, and that one asks.
test("warns at another provider's mode that is called auto", async () => {
  const saved = store({ rows: { default: { provider: "codex", model: "gpt", thinking: null, mode: "auto" } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(codex));
  expect((await row("default")).getByText(mayStop)).toBeTruthy();
});

test("a provider without an unattended mode gets its default mode, with the warning", async () => {
  renderInPaseo(<SettingsScreen {...surfaceProps} />, store().answer, offering(asking));
  await choose("default", "Provider", "Asking");
  await shows("default", { Mode: "Build" });
  expect((await row("default")).getByText(mayStop)).toBeTruthy();
});

test("a provider without models and modes shows Provider's choice, which is valid", async () => {
  const saved = store();
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(plain));

  await choose("default", "Provider", "Plain");
  const chosen = "Provider's choice";
  await shows("default", { Provider: "Plain", Model: chosen, Thinking: chosen, Mode: chosen });
  expect(saved.values.rows.default).toEqual({ provider: "plain", model: null, thinking: null, mode: null });
  expect((await row("default")).queryByRole("alert")).toBeNull();
  expect((await row("default")).queryByText(mayStop)).toBeNull();
});

const gone = "No longer offered";

// Only the choice that is gone is marked. What depends on it cannot be judged, and stays as it is.
test.each([
  { field: "Provider", stored: { ...onClaude, provider: "gone" }, shown: "gone" },
  { field: "Provider", stored: { ...onClaude, provider: "off" }, shown: "Switched off" },
  { field: "Model", stored: { ...onClaude, model: "claude-gone" }, shown: "claude-gone" },
  { field: "Thinking", stored: { ...onClaude, thinking: "ultra" }, shown: "ultra" },
  { field: "Mode", stored: { ...onClaude, mode: "yolo" }, shown: "yolo" },
])("keeps and marks the $field $shown", async ({ field, stored, shown }) => {
  const saved = store({ rows: { default: stored } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, off));

  await shows("default", { [field]: shown });
  const marks = (await row("default")).getAllByRole("alert");
  expect(marks.map((mark) => mark.textContent)).toEqual([gone]);
  expect(marks[0]?.parentElement?.textContent).toContain(field);
  expect(saved.answer).toHaveBeenCalledExactlyOnceWith("settings.settings.read", {});
});

// Paseo still runs a model that it no longer offers for new choices.
test("does not mark a model that Paseo only hides", async () => {
  const saved = store({ rows: { default: { ...onClaude, model: "claude-hidden", thinking: null } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  await shows("default", { Model: "Hidden one" });
  expect((await row("default")).queryByRole("alert")).toBeNull();
});

test("a choice that is gone can be replaced", async () => {
  const saved = store({ rows: { default: { ...onClaude, model: "claude-gone" } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  await choose("default", "Model", "Opus");
  await shows("default", { Model: "Opus" });
  expect((await row("default")).queryByRole("alert")).toBeNull();
});

test.each([
  { field: "Model", stored: { model: "old" } },
  { field: "Thinking", stored: { thinking: "high" } },
  { field: "Mode", stored: { mode: "yolo" } },
])("a $field that is gone can be given up where there is nothing else to choose", async ({ field, stored }) => {
  const nothingChosen = { provider: "plain", model: null, thinking: null, mode: null };
  const model = "thinking" in stored ? { model: "one" } : {};
  const saved = store({ rows: { default: { ...nothingChosen, ...model, ...stored } } });
  const models = "thinking" in stored ? [{ provider: "plain", id: "one", label: "One" }] : [];
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering({ ...plain, models }));
  expect((await (await row("default")).findByRole("alert")).textContent).toBe(gone);
  await choose("default", field, "Provider's choice");
  await shows("default", { [field]: "Provider's choice" });
  expect((await row("default")).queryByRole("alert")).toBeNull();
  expect(saved.values.rows.default).toEqual({ ...nothingChosen, ...model });
});

const onCodex = { provider: "codex", model: "gpt", thinking: null, mode: "full-access" };

const optionalRows = [
  ["refine", "Refine"],
  ["mapTicket", "Map ticket"],
  ["spec", "Spec"],
  ["trim", "Trim"],
  ["tickets", "Tickets"],
  ["implement", "Implement"],
  ["settle", "Settle"],
  ["pr", "PR"],
  ["merge", "Merge"],
  ["rollout", "Rollout"],
  ["implementer", "Implementer"],
] as const;

const reviewers = [
  ["codeReview", "Code review"],
  ["securityReview", "Security review"],
] as const;

const turn = async (name: string) => fireEvent.click((await row(name)).getByRole("switch"));

test("every other row is off at first, and says what it follows", async () => {
  renderInPaseo(<SettingsScreen {...surfaceProps} />, store({ rows: { default: onClaude } }).answer, offering(claude));

  for (const [name, label] of optionalRows) {
    const shown = await row(name);
    expect(shown.getByRole("switch", { name: label })).toHaveProperty("checked", false);
    expect(shown.getByText(name === "implementer" ? /^Same as Implement\./ : "Same as Default")).toBeTruthy();
    expect(shown.queryAllByRole("button")).toHaveLength(0);
  }
});

// The title of each section with its cards and buttons, from top to bottom.
const sections = () =>
  screen.getAllByTestId("settings-section").map(({ children }) => {
    const [title, ...parts] = children;
    return [title?.textContent, parts.map((part) => cardName(part) ?? part.textContent)];
  });
const cardName = (part: Element) => part.getAttribute("data-testid")?.replace("settings-row-", "");

test("the settings are divided by the phases, each with the cards of its stages in their order", async () => {
  renderInPaseo(<SettingsScreen {...surfaceProps} />, store().answer, offering(claude));
  await row("default");
  expect(sections()).toEqual([
    ["Default", ["default"]],
    ["Plan", ["refine", "mapTicket", "cap", "spec", "trim", "tickets"]],
    ["Build", ["implement", "implementer", "settle", "codeReview", "securityReview", "Add a custom reviewer", "pr"]],
    ["Ship", ["merge", "rollout"]],
    ["Skills", ["skills"]],
  ]);
});

test("the custom reviewers, the button that adds one and the Review row stand between Settle and PR", async () => {
  const custom = [
    { id: "wording", name: "Wording" },
    { id: "speed", name: "Performance", prompt: "Look for slow code.", isOn: true, row: onClaude },
  ];
  const saved = store({ rows: { default: onClaude }, review: { custom } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  await row("default");
  const reviewCards = ["codeReview", "securityReview", "wording", "speed", "Add a custom reviewer", "review"];
  expect(sections()[2]).toEqual(["Build", ["implement", "implementer", "settle", ...reviewCards, "pr"]]);
});

test("the Implementer row says which child agents it applies to, on or off", async () => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  const hint =
    "Applies to every child agent under Implement, Settle and Merge, and to those that fix what Review finds.";

  expect((await row("implementer")).getByText(`Same as Implement. ${hint}`)).toBeTruthy();
  await turn("implementer");
  await shows("implementer", { Model: "Opus" });
  expect((await row("implementer")).getByText(hint)).toBeTruthy();
});

test.each(optionalRows)("switching %s on copies the values it had until then", async (name) => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));

  await turn(name);
  await shows(name, { Provider: "Claude", Model: "Opus", Thinking: "Medium", Mode: "Auto mode" });
  expect((await row(name)).queryByText(/Same as/)).toBeNull();
  expect(saved.values.rows).toEqual({ ...store().values.rows, default: onClaude, [name]: onClaude });
});

test("switching Implementer on copies the Implement row when that is on", async () => {
  const saved = store({ rows: { default: onClaude, implement: onCodex } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));
  await turn("implementer");
  await shows("implementer", { Provider: "Codex" });
  expect(saved.values.rows.implementer).toEqual(onCodex);
});

test("a row that is on no longer follows the Default row", async () => {
  const saved = store({ rows: { default: onClaude, spec: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));

  await choose("default", "Provider", "Codex");
  await shows("default", { Provider: "Codex" });
  await shows("spec", { Provider: "Claude" });
  await choose("spec", "Model", "Haiku");
  await shows("spec", { Model: "Haiku" });
  expect(saved.values.rows).toMatchObject({ default: onCodex, spec: { model: "claude-haiku" } });
});

const lens = { id: "lens", name: "Performance", prompt: "Look for slow code." };

const isOn = async (name: string) => (await row(name)).getByRole<HTMLInputElement>("switch").checked;
const whenSaved = async (name: string, value: boolean) => waitFor(async () => expect(await isOn(name)).toBe(value));

test("both reviewers are off at first, and say what they do", async () => {
  renderInPaseo(<SettingsScreen {...surfaceProps} />, store({ rows: { default: onClaude } }).answer, offering(claude));
  const code = await row("codeReview");
  expect(code.getByRole("switch", { name: "Code review" })).toHaveProperty("checked", false);
  expect(
    code.getByText(
      "Claude's /code-review looks at the draft PR after Settle, and what it finds is fixed. The thinking level is also the effort of the command.",
    ),
  ).toBeTruthy();
  const security = await row("securityReview");
  expect(security.getByRole("switch", { name: "Security review" })).toHaveProperty("checked", false);
  expect(
    security.getByText("Claude's /security-review looks at the draft PR after Settle, and what it finds is fixed."),
  ).toBeTruthy();
  for (const shown of [code, security]) expect(shown.queryAllByRole("button")).toEqual([]);
  expect(screen.queryByTestId("settings-row-review")).toBeNull();
});

test("the Review row shows only while a reviewer is on, and says what it applies to", async () => {
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens] } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));
  const applies = "Applies to the agent that checks the findings, not to the reviewers.";

  await turn("codeReview");
  const own = await row("review");
  expect(own.getByRole("switch", { name: "Review" })).toHaveProperty("checked", false);
  expect(own.getByText(`Same as Default. ${applies}`)).toBeTruthy();
  await whenSaved("codeReview", true);
  await turn("securityReview");
  await whenSaved("securityReview", true);
  await turn("codeReview");
  await whenSaved("codeReview", false);

  // Any provider will do for it.
  await turn("review");
  await shows("review", { Provider: "Claude" });
  await choose("review", "Provider", "Codex");
  await shows("review", { Provider: "Codex", Model: "GPT" });
  expect((await row("review")).getByText(applies)).toBeTruthy();
  expect(screen.queryAllByRole("alert")).toEqual([]);

  await turn("securityReview");
  await waitFor(() => expect(screen.queryByTestId("settings-row-review")).toBeNull());
  await turn("lens");
  await row("review");
  expect(saved.values.rows.review).toEqual(onCodex);
});

test.each(reviewers)(
  "switching %s on for the first time fills in Default's values, and then its row is its own",
  async (id) => {
    const saved = store({ rows: { default: { ...onClaude, thinking: "high" } } });
    renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));

    await turn(id);
    await shows(id, { Provider: "Claude", Model: "Opus", Thinking: "High", Mode: "Auto mode" });
    const filledIn = { isOn: true, row: { ...onClaude, thinking: "high" } };
    expect(saved.values.review).toEqual({ ...store().values.review, [id]: filledIn });

    await choose("default", "Provider", "Codex");
    await shows("default", { Provider: "Codex" });
    await shows(id, { Provider: "Claude", Model: "Opus", Thinking: "High" });
    await choose(id, "Model", "Haiku");
    await shows(id, { Model: "Haiku", Thinking: "Off" });

    await turn(id);
    await waitFor(async () => expect((await row(id)).queryAllByRole("button")).toEqual([]));
    const haiku = { ...onClaude, model: "claude-haiku", thinking: "off" };
    expect(saved.values.review[id]).toEqual({ isOn: false, row: haiku });
    await turn(id);
    await shows(id, { Provider: "Claude", Model: "Haiku", Thinking: "Off" });
    expect(saved.values.review[id]).toEqual({ isOn: true, row: haiku });
  },
);

// Neither one that is off nor one of another type is a Claude that works.
test.each([
  ["another provider", onCodex],
  ["a provider that is gone", { ...onClaude, provider: "gone" }],
])("where Default is %s, a reviewer starts with the first Claude provider that works", async (_, byDefault) => {
  const saved = store({ rows: { default: byDefault } });
  const providers = offering(codex, { ...claude, enabled: false }, claudeAtWork, {
    ...claudeAtWork,
    provider: "third",
  });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, providers);

  await turn("securityReview");
  await shows("securityReview", { Provider: "Claude at work", Model: "Opus", Thinking: "Medium", Mode: "Auto mode" });
  expect(saved.values.review.securityReview).toEqual({ isOn: true, row: { ...onClaude, provider: "claude-work" } });
});

test("a Default row of a second Claude account is what a reviewer starts with", async () => {
  const atWork = { ...onClaude, provider: "claude-work" };
  const saved = store({ rows: { default: atWork } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, claudeAtWork));
  await turn("codeReview");
  await shows("codeReview", { Provider: "Claude at work" });
  expect(saved.values.review.codeReview.row).toEqual(atWork);
});

const textField = async (id: string, label: string) =>
  (await row(id)).findByRole<HTMLInputElement>("textbox", { name: label });

async function typeIn(id: string, label: string, text: string) {
  fireEvent.change(await textField(id, label), { target: { value: text } });
}

async function write(id: string, label: string, text: string) {
  await typeIn(id, label, text);
  fireEvent.blur(await textField(id, label));
}

const customCards = () =>
  screen
    .getAllByRole("button", { name: "Remove this reviewer" })
    .map((button) => button.closest('[data-testid^="settings-row-"]')?.getAttribute("data-testid"));

test("a custom reviewer can be added, named, given a prompt, and switched on and off, which keeps everything", async () => {
  const saved = store({ rows: { default: onCodex } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(codex, claude));

  await press("Add a custom reviewer");
  await screen.findByRole("switch", { name: "New reviewer" });
  const { id = "" } = saved.values.review.custom[0] ?? {};
  expect(saved.values.review.custom).toEqual([{ id, isOn: false, name: "", prompt: "", row: null }]);
  expect((await row(id)).getByText("It also appears on the PR.")).toBeTruthy();
  expect((await textField(id, "Name")).maxLength).toBe(60);
  // Only the one that removes it.
  expect((await row(id)).getAllByRole("button")).toHaveLength(1);
  expect(screen.queryByTestId("settings-row-review")).toBeNull();

  await write(id, "Name", " Performance ");
  await (await row(id)).findByRole("switch", { name: "Performance" });
  await write(id, "Prompt", "\nLook for slow code.\n\nNothing else.\n");
  const written = { id, name: "Performance", prompt: "Look for slow code.\n\nNothing else." };
  await waitFor(() => expect(saved.values.review.custom).toEqual([{ ...written, isOn: false, row: null }]));
  expect((await textField(id, "Name")).value).toBe("Performance");

  await turn(id);
  await shows(id, { Provider: "Codex", Model: "GPT", Thinking: "Provider's choice", Mode: "Full Access" });
  expect(saved.values.review.custom).toEqual([{ ...written, isOn: true, row: onCodex }]);
  // Any provider will do.
  await choose(id, "Provider", "Claude");
  await shows(id, { Provider: "Claude", Model: "Opus" });
  await turn(id);
  await whenSaved(id, false);
  expect((await row(id)).getAllByRole("button")).toHaveLength(1);
  expect(saved.values.review.custom).toEqual([{ ...written, isOn: false, row: onClaude }]);
  await turn(id);
  await shows(id, { Provider: "Claude", Model: "Opus" });
});

test("custom reviewers stay in the order they were added, after Claude's two", async () => {
  const custom = [
    { id: "2", name: "Wording" },
    { id: "1", name: "Performance" },
  ];
  const saved = store({ rows: { default: onClaude }, review: { custom } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  await row("2");
  expect(customCards()).toEqual(["settings-row-2", "settings-row-1"]);
  await press("Add a custom reviewer");
  await screen.findByRole("switch", { name: "New reviewer" });
  const added = saved.values.review.custom.at(-1)?.id;
  expect(customCards()).toEqual(["settings-row-2", "settings-row-1", `settings-row-${added}`]);
  const labels = screen.getAllByRole("switch").map((control) => control.getAttribute("aria-label"));
  const first = labels.indexOf("Code review");
  const reviewerLabels = ["Code review", "Security review", "Wording", "Performance", "New reviewer"];
  expect(labels.slice(first, first + 5)).toEqual(reviewerLabels);
});

test("removing a custom reviewer asks first, and Cancel removes nothing", async () => {
  const other = { id: "other", name: "Wording", prompt: "Look for long sentences." };
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens, other] } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  const ask = async () => {
    fireEvent.click((await row("lens")).getByRole("button", { name: "Remove this reviewer" }));
    return within(await screen.findByRole("dialog", { name: "Remove “Performance”?" }));
  };

  const dialog = await ask();
  expect(
    dialog.getByText("Its name, prompt and settings are deleted. A Review that has started keeps it."),
  ).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(saved.answer).toHaveBeenCalledExactlyOnceWith("settings.settings.read", {});

  fireEvent.click((await ask()).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(screen.queryByTestId("settings-row-lens")).toBeNull());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(saved.values.review.custom).toMatchObject([other]);
});

const alerts = async (id: string) => (await row(id)).queryAllByRole("alert").map(({ textContent }) => textContent);

test("a custom reviewer says what is missing only while it is on", async () => {
  const saved = store({ rows: { default: onClaude }, review: { custom: [{ id: "lens" }] } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  expect(await alerts("lens")).toEqual([]);
  await turn("lens");
  await whenSaved("lens", true);
  expect(await alerts("lens")).toEqual(["Give it a name.", "Write a prompt."]);
  await write("lens", "Name", "Performance");
  expect(await alerts("lens")).toEqual(["Write a prompt."]);
  await write("lens", "Prompt", "Look for slow code.");
  expect(await alerts("lens")).toEqual([]);
});

const RULES_LABEL = "The plugin adds this to the prompt";

test("what the plugin adds to a prompt shows below it, only while the reviewer is on", async () => {
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens] } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  expect((await row("lens")).queryByText(RULES_LABEL)).toBeNull();

  await turn("lens");
  const block = await (await row("lens")).findByText(/^## Rules for this review/);
  expect(block.textContent).toBe(RULES);
  const label = (await row("lens")).getByText(RULES_LABEL);
  const { DOCUMENT_POSITION_FOLLOWING: after } = Node;
  expect((await textField("lens", "Prompt")).compareDocumentPosition(label) & after).toBeTruthy();
  expect(label.compareDocumentPosition(block) & after).toBeTruthy();
  const provider = (await row("lens")).getByRole("button", { name: /^Provider: / });
  expect(block.compareDocumentPosition(provider) & after).toBeTruthy();

  await turn("lens");
  await whenSaved("lens", false);
  expect((await row("lens")).queryByText(RULES_LABEL)).toBeNull();
  expect((await row("lens")).queryByText(/^## Rules/)).toBeNull();
});

test("while the plugin's own text loads, and once that has failed, the rest of the card stays usable", async () => {
  const { promise, reject } = Promise.withResolvers<unknown>();
  const custom = [{ ...lens, isOn: true, row: onClaude }];
  const saved = store({ rows: { default: onClaude }, review: { custom } }, () => promise);
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));
  await shows("lens", { Provider: "Claude" });
  expect((await row("lens")).getByText(RULES_LABEL)).toBeTruthy();
  expect((await row("lens")).getByText("Loading…")).toBeTruthy();
  await write("lens", "Prompt", "Look for slow loops.");
  await choose("lens", "Provider", "Codex");
  await shows("lens", { Provider: "Codex" });
  expect(saved.values.review.custom).toMatchObject([{ prompt: "Look for slow loops.", row: onCodex }]);

  reject(new Error("The plugin stopped"));
  await (await row("lens")).findByText("The plugin stopped");
  expect((await row("lens")).getByText(RULES_LABEL)).toBeTruthy();
  expect((await row("lens")).queryByText("Loading…")).toBeNull();
  await write("lens", "Name", "Speed");
  await choose("lens", "Provider", "Claude");
  await shows("lens", { Provider: "Claude" });
  await turn("lens");
  await whenSaved("lens", false);
  expect((await row("lens")).queryByText("The plugin stopped")).toBeNull();
  expect(saved.values.review.custom).toMatchObject([{ name: "Speed", row: onClaude }]);
});

// Claude's two are off here.
test.each(["security review", "WORDING"])("the name %s is taken, and only one that is on says so", async (name) => {
  const custom = [
    { ...lens, name },
    { ...lens, id: "other", name: "Wording", isOn: true, row: onClaude },
    { ...lens, id: "off", name: "Wording" },
  ];
  const saved = store({ rows: { default: onClaude }, review: { custom } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  expect(await alerts("lens")).toEqual([]);
  // Those that are off take no name.
  expect(await alerts("other")).toEqual([]);
  await turn("lens");
  await whenSaved("lens", true);
  expect(await alerts("lens")).toEqual(["Another reviewer has this name."]);
  expect(await alerts("off")).toEqual([]);
  await write("lens", "Name", "Performance");
  expect(await alerts("lens")).toEqual([]);
});

// With a mouse the field is left first, and on a phone it isn't.
test.each([
  ["left before", write],
  ["still in use at", typeIn],
])("what is typed in a field that is %s the next press is saved with it", async (_, enter) => {
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens] } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  await enter("lens", "Name", "Speed");
  await enter("lens", "Prompt", "Look for slow loops.");
  await turn("lens");
  await whenSaved("lens", true);
  const typed = { ...lens, name: "Speed", prompt: "Look for slow loops." };
  expect(saved.values.review.custom).toEqual([{ ...typed, isOn: true, row: onClaude }]);

  await enter("lens", "Name", "Readers");
  await press("Add a custom reviewer");
  await screen.findByRole("switch", { name: "New reviewer" });
  expect(saved.values.review.custom).toMatchObject([{ name: "Readers" }, { name: "" }]);

  await enter("lens", "Name", "Loops");
  fireEvent.click((await row("lens")).getByRole("button", { name: "Remove this reviewer" }));
  expect(await screen.findByRole("dialog", { name: "Remove “Loops”?" })).toBeTruthy();
});

test("before the Default row is set, a custom reviewer can be added and written, and switched off but not on", async () => {
  const on = { ...lens, id: "on", name: "Wording", isOn: true, row: onClaude };
  const saved = store({ review: { custom: [lens, on] } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  expect((await row("lens")).getByRole("switch")).toHaveProperty("disabled", true);
  await write("lens", "Name", "Speed");
  await waitFor(() => expect(saved.values.review.custom[0]?.name).toBe("Speed"));
  await turn("on");
  await whenSaved("on", false);
  expect((await row("on")).getByRole("switch")).toHaveProperty("disabled", true);
});

const NEEDS_CLAUDE = "Needs Claude, and Paseo has no Claude provider that is switched on and works.";

test("without a Claude provider that works, a reviewer can't be switched on and says why", async () => {
  const saved = store({ rows: { default: onCodex }, review: { securityReview: { row: onClaude } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(codex, { ...claude, enabled: false }));
  for (const [id] of reviewers) {
    expect((await row(id)).getByText(NEEDS_CLAUDE)).toBeTruthy();
    expect((await row(id)).getByRole("switch")).toHaveProperty("disabled", true);
  }
});

test("a reviewer whose Claude no longer works is marked, and can be switched off but not on again", async () => {
  const saved = store({ rows: { default: onCodex }, review: { codeReview: { isOn: true, row: onClaude } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(codex, { ...claude, enabled: false }));
  await shows("codeReview", { Provider: "Claude" });
  expect((await row("codeReview")).getByRole("alert").textContent).toBe(gone);
  await turn("codeReview");
  await whenSaved("codeReview", false);
  expect((await row("codeReview")).getByRole("switch")).toHaveProperty("disabled", true);
  expect(saved.values.review.codeReview).toEqual({ isOn: false, row: onClaude });
});

test("a reviewer is offered Claude providers alone, and any other one is marked as gone", async () => {
  const saved = store({ rows: { default: onClaude }, review: { codeReview: { isOn: true, row: onCodex } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex, claudeAtWork, off));
  await shows("codeReview", { Provider: "Codex" });
  expect((await row("codeReview")).getByRole("alert").textContent).toBe(gone);

  fireEvent.click((await row("codeReview")).getByRole("button", { name: /^Provider: / }));
  const items = (await row("codeReview")).getAllByRole("menuitem").map(({ textContent }) => textContent);
  // The first one is what is stored.
  expect(items).toEqual(["Codex", "Claude", "Claude at work"]);
  fireEvent.click((await row("codeReview")).getByRole("menuitem", { name: "Claude at work" }));
  await shows("codeReview", { Provider: "Claude at work" });
  expect((await row("codeReview")).queryByRole("alert")).toBeNull();
});

test("before the Default row is set, a reviewer can be switched off but not on", async () => {
  const saved = store({ review: { codeReview: { isOn: true, row: onClaude } } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  expect((await row("securityReview")).getByRole("switch")).toHaveProperty("disabled", true);
  expect((await row("review")).getByRole("switch")).toHaveProperty("disabled", true);

  await turn("codeReview");
  await whenSaved("codeReview", false);
  expect((await row("codeReview")).getByRole("switch")).toHaveProperty("disabled", true);
});

test("a row can be switched off again", async () => {
  const saved = store({ rows: { default: onClaude, refine: onCodex } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));
  await shows("refine", { Provider: "Codex" });

  await turn("refine");
  expect(await (await row("refine")).findByText("Same as Default")).toBeTruthy();
  expect(saved.values.rows.refine).toBeNull();
});

// The row of a stage that is gone.
test("settings that were stored with a row Chart can still be read and saved", async () => {
  const saved = store({ rows: { default: onClaude, chart: onCodex, spec: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));
  await shows("spec", { Provider: "Claude" });
  expect(screen.queryByText("Chart")).toBeNull();
  await choose("spec", "Model", "Haiku");
  await shows("spec", { Model: "Haiku" });
  const spec = { ...onClaude, model: "claude-haiku", thinking: "off" };
  expect(saved.values.rows).toEqual({ ...store().values.rows, default: onClaude, spec });
});

// There is nothing to copy yet, and a row is never partly set.
test("no other row can be switched on before the Default row is set", async () => {
  renderInPaseo(<SettingsScreen {...surfaceProps} />, store().answer, offering(claude));
  for (const [name] of optionalRows) {
    expect((await row(name)).getByRole("switch")).toHaveProperty("disabled", true);
  }
  await choose("default", "Provider", "Claude");
  await shows("default", { Provider: "Claude" });
  expect((await row("refine")).getByRole("switch")).toHaveProperty("disabled", false);
});

const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

test("the cap on parallel conversations is 2 at first, and goes up and down in whole numbers from 1", async () => {
  const saved = store();
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  const cap = async (value: string) => expect(await (await row("cap")).findByText(value)).toBeTruthy();
  await cap("2");

  await press("More parallel conversations");
  await cap("3");
  expect(saved.values.parallelConversations).toBe(3);
  await press("Fewer parallel conversations");
  await cap("2");
  await press("Fewer parallel conversations");
  await cap("1");
  expect(screen.getByRole("button", { name: "Fewer parallel conversations" })).toHaveProperty("disabled", true);
  expect(saved.values.parallelConversations).toBe(1);
});

test("shows that it is loading until both the settings and the providers are there", async () => {
  const providers = Promise.withResolvers<Snapshot>();
  const settings = Promise.withResolvers<unknown>();
  renderInPaseo(<SettingsScreen {...surfaceProps} />, () => settings.promise, {
    providers: { waitForReady: () => providers.promise },
  });
  expect(screen.getByText("Loading…")).toBeTruthy();

  settings.resolve({ status: "ready", values: { rows: { default: onClaude } }, revision: "1" });
  await settings.promise;
  expect(screen.getByText("Loading…")).toBeTruthy();

  providers.resolve(await offering(claude).providers.waitForReady());
  await shows("default", { Model: "Opus" });
  expect(screen.queryByText("Loading…")).toBeNull();
});

test("shows why the settings could not be loaded, and tries again", async () => {
  const saved = store({ rows: { default: onClaude } });
  saved.answer.mockRejectedValueOnce(new Error("The plugin stopped"));
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));

  expect(await screen.findByText("Could not load the settings")).toBeTruthy();
  expect(screen.getByText("The plugin stopped")).toBeTruthy();
  await press("Try again");
  await shows("default", { Model: "Opus" });
  expect(screen.queryByText("Could not load the settings")).toBeNull();
});

// Without the providers nothing could be judged or chosen, and the stored choices must not look gone.
test("shows why the providers could not be loaded, and tries again", async () => {
  const waitForReady = vi
    .fn(offering(claude).providers.waitForReady)
    .mockRejectedValueOnce(new Error("Timed out after 60 seconds"));
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, { providers: { waitForReady } });

  expect(await screen.findByText("Could not load the providers")).toBeTruthy();
  expect(screen.getByText("Timed out after 60 seconds")).toBeTruthy();
  expect(screen.queryByText(gone)).toBeNull();
  await press("Try again");
  await shows("default", { Model: "Opus" });
});

// Opened again, the screen asks anew. The last list is still there, and so is what the human types meanwhile.
test("goes on with the last providers when they can't be loaded again", async () => {
  const waitForReady = vi.fn(offering(claude).providers.waitForReady);
  renderInPaseo(<Leavable />, store({ rows: { default: onClaude } }).answer, { providers: { waitForReady } });
  await shows("default", { Model: "Opus" });
  await press("Leave");
  const again = Promise.withResolvers<Snapshot>();
  waitForReady.mockReturnValueOnce(again.promise);
  await press("Open");
  await typeIn("skills", "Directory of your own", "/home/ada");
  await act(async () => again.reject(new Error("Timed out after 60 seconds")));
  expect((await textField("skills", "Directory of your own")).value).toBe("/home/ada");
  expect(screen.queryByText("Could not load the providers")).toBeNull();
});

// The Run tab names models by a list that can be hours old, on which a provider can still be switched off.
test("shows why the providers could not be loaded also while a Run tab is open", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => void vi.useRealTimers());
  const server = new Subscriptions();
  const uses = [{ provider: "claude", model: "claude-opus" }];
  const agents = [agent("Refine", "running", { stats: { uses } })];
  server.send(runSubscription, {
    run: { work: "Visitors book a table", stages: [{ name: "Refine", state: "running", agents }], summary: null },
  });
  const RunTab = loadClientPart(server).panels.get("run")?.Component as ComponentType<PluginWorkspacePanelProps>;
  const waitForReady = vi.fn(offering(claude).providers.waitForReady);
  renderInPaseo(
    <>
      <OpenPanel Component={RunTab} />
      <Leavable isOpenAtFirst={false} />
    </>,
    store({ rows: { default: onClaude } }).answer,
    { providers: { waitForReady } },
    server,
  );
  await waitFor(() => expect(waitForReady).toHaveBeenCalledTimes(1));
  waitForReady.mockRejectedValueOnce(new Error("Timed out after 60 seconds"));
  await press("Open");
  expect(await screen.findByText("Could not load the providers")).toBeTruthy();
  // They wait for the button.
  await act(() => vi.advanceTimersByTimeAsync(600_000));
  expect(waitForReady).toHaveBeenCalledTimes(2);
  await press("Try again");
  await shows("default", { Model: "Opus" });
});

test("says when Paseo offers no provider at all", async () => {
  renderInPaseo(<SettingsScreen {...surfaceProps} />, store().answer, offering(off));
  expect((await row("default")).getByText("Paseo has no provider that is switched on and works.")).toBeTruthy();
});

// Paseo refuses to read them, and only a reset would overwrite them. The screen offers none.
test("leaves settings alone that a newer version of the plugin stored, and says so", async () => {
  const answer = vi.fn(async () => ({
    status: "invalid",
    revision: "1",
    error: "Settings were saved by a newer plugin version",
  }));
  renderInPaseo(<SettingsScreen {...surfaceProps} />, answer, offering(claude));

  expect(await screen.findByText("These settings cannot be read")).toBeTruthy();
  expect(screen.getByText("Settings were saved by a newer plugin version")).toBeTruthy();
  expect(screen.getByText(/They are left as they are\./)).toBeTruthy();
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  expect(screen.queryAllByRole("switch")).toHaveLength(0);
  expect(answer).toHaveBeenCalledExactlyOnceWith("settings.settings.read", {});
});

// A second change on top of one that is not stored yet would be refused.
test("takes no second change while one is being saved", async () => {
  const saved = store({ rows: { default: onClaude } });
  const written = Promise.withResolvers<void>();
  const answer = async (method: string, input: unknown) => {
    if (method === "settings.settings.write") await written.promise;
    return saved.answer(method, input);
  };
  renderInPaseo(<SettingsScreen {...surfaceProps} />, answer, offering(claude));

  await choose("default", "Model", "Haiku");
  await waitFor(() => expect(screen.getByRole("switch", { name: "Refine" })).toHaveProperty("disabled", true));
  expect(screen.getByRole("button", { name: "Mode: Auto mode" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("button", { name: "More parallel conversations" })).toHaveProperty("disabled", true);

  written.resolve();
  await shows("default", { Model: "Haiku" });
  expect(screen.getByRole("switch", { name: "Refine" })).toHaveProperty("disabled", false);
});

// A browser without a network can still reach Paseo on its own machine.
test("reads and saves the settings while the browser is offline", async () => {
  onlineManager.setOnline(false);
  onTestFinished(() => onlineManager.setOnline(true));
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  await turn("refine");
  await shows("refine", { Model: "Opus" });
  expect(saved.values.rows.refine).toEqual(onClaude);
});

// Another device changed the settings since this one read them.
test("says when a change was not saved, and shows the stored settings after a reload", async () => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  await row("default");
  await saved.answer("settings.settings.write", { revision: "0", values: { rows: { default: onCodex } } });

  await choose("default", "Model", "Haiku");
  expect(await screen.findByText("The last change was not saved")).toBeTruthy();
  expect(screen.getByText("Changed elsewhere")).toBeTruthy();
  await shows("default", { Model: "Opus" });

  await press("Reload");
  await shows("default", { Provider: "codex", Model: "gpt" });
  expect(screen.queryByText("The last change was not saved")).toBeNull();
  expect(saved.values.rows.default).toEqual(onCodex);
});

// Paseo passes on what another device saves, also while the human is choosing here. The choice then starts from that.
test("an open menu stays open when another device sets the row, and its choice counts", async () => {
  const saved = store();
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude, codex));
  fireEvent.click(await screen.findByRole("button", { name: "Provider: Choose a provider" }));

  await saved.answer("settings.settings.write", {
    revision: "0",
    values: { rows: { default: onClaude }, parallelConversations: 5 },
  });
  // Makes the stand-in read again, in place of Paseo's push.
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  await shows("default", { Provider: "Claude" });

  fireEvent.click((await row("default")).getByRole("menuitem", { name: "Codex" }));
  await shows("default", { Provider: "Codex" });
  expect(saved.values).toMatchObject({ rows: { default: onCodex }, parallelConversations: 5 });
});

const directoryField = async () =>
  (await row("skills")).findByRole<HTMLInputElement>("textbox", { name: "Directory of your own" });

async function nameDirectory(text: string) {
  fireEvent.change(await directoryField(), { target: { value: text } });
  fireEvent.blur(await directoryField());
}

test("shows the commit of the shipped skills", async () => {
  renderInPaseo(<SettingsScreen {...surfaceProps} />, store().answer, offering(claude));
  const shipped = `mattpocock/skills at ${bundled.commit.slice(0, 7)}, ${bundled.date}`;
  expect((await row("skills")).getByText(shipped)).toBeTruthy();
  expect((await directoryField()).value).toBe("");
});

// Every keystroke would store a path that isn't there.
test("saves the directory of the skills once it is typed, and takes it back when the field is emptied", async () => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));

  fireEvent.change(await directoryField(), { target: { value: " /home/ada/skills " } });
  expect(saved.values.skillsDirectory).toBeNull();
  fireEvent.blur(await directoryField());
  await waitFor(async () => expect((await directoryField()).value).toBe("/home/ada/skills"));
  expect(saved.values).toMatchObject({ rows: { default: onClaude }, skillsDirectory: "/home/ada/skills" });

  await nameDirectory(" ");
  await waitFor(() => expect(saved.values.skillsDirectory).toBeNull());
  expect((await directoryField()).value).toBe("");
});

test("saves nothing when the directory stays the same", async () => {
  const saved = store({ skillsDirectory: "/home/ada/skills" });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  expect((await directoryField()).value).toBe("/home/ada/skills");
  await nameDirectory("/home/ada/skills ");
  expect((await directoryField()).value).toBe("/home/ada/skills");
  expect(saved.answer).toHaveBeenCalledExactlyOnceWith("settings.settings.read", {});
});

// Holds back the writes until each is let through, as a slow connection does.
function slowly(saved: ReturnType<typeof store>) {
  const waiting: (() => void)[] = [];
  const answer = async (method: string, input: unknown) => {
    if (method === "settings.settings.write") await new Promise<void>((resolve) => waiting.push(resolve));
    return saved.answer(method, input);
  };
  const letThrough = async () => {
    await waitFor(() => expect(waiting).toHaveLength(1));
    waiting.pop()?.();
  };
  return { answer, waiting, letThrough };
}

// A mouse leaves the field before it presses, and the field is still being saved then.
test("a press that ends the typing counts too, while what was typed is being saved", async () => {
  const saved = store({ rows: { default: onClaude } });
  const { answer, waiting, letThrough } = slowly(saved);
  renderInPaseo(<SettingsScreen {...surfaceProps} />, answer, offering(claude));

  await nameDirectory("/home/ada/skills");
  await waitFor(() => expect(waiting).toHaveLength(1));
  await turn("refine");
  await letThrough();
  await letThrough();
  await shows("refine", { Model: "Opus" });
  expect(saved.values).toMatchObject({ rows: { refine: onClaude }, skillsDirectory: "/home/ada/skills" });
});

// On a phone, a press doesn't leave the field.
test("a press saves what is typed also when the field is not left", async () => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  fireEvent.change(await directoryField(), { target: { value: "/home/ada/skills" } });
  await turn("refine");
  await shows("refine", { Model: "Opus" });
  expect(saved.values).toMatchObject({ rows: { refine: onClaude }, skillsDirectory: "/home/ada/skills" });
});

test("what is typed during a save stays, and is saved after it", async () => {
  const saved = store({ rows: { default: onClaude } });
  const { answer, letThrough } = slowly(saved);
  renderInPaseo(<SettingsScreen {...surfaceProps} />, answer, offering(claude));
  await nameDirectory("/home/ada");
  fireEvent.change(await directoryField(), { target: { value: "/home/ada/skills" } });
  await letThrough();
  await waitFor(() => expect(saved.values.skillsDirectory).toBe("/home/ada"));
  expect((await directoryField()).value).toBe("/home/ada/skills");
  fireEvent.blur(await directoryField());
  await letThrough();
  await waitFor(() => expect(saved.values.skillsDirectory).toBe("/home/ada/skills"));
});

// Another device changed the settings meanwhile.
test("what is typed survives a save that failed, and is saved after the reload", async () => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<SettingsScreen {...surfaceProps} />, saved.answer, offering(claude));
  await row("default");
  await saved.answer("settings.settings.write", { revision: "0", values: { rows: { default: onCodex } } });

  await nameDirectory("/home/ada/skills");
  expect(await screen.findByText("The last change was not saved")).toBeTruthy();
  expect((await directoryField()).value).toBe("/home/ada/skills");
  await press("Reload");
  await waitFor(() => expect(saved.values.skillsDirectory).toBe("/home/ada/skills"));
  expect(saved.values.rows.default).toEqual(onCodex);
});

// Another device saves meanwhile, and Paseo passes that on.
async function saveElsewhere(saved: ReturnType<typeof store>) {
  const values = { ...saved.values, parallelConversations: 5 };
  await saved.answer("settings.settings.write", { revision: "0", values });
  // Makes the stand-in read again, in place of Paseo's push.
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  await (await row("cap")).findByText("5");
}

test("what is typed is saved with the press that waited for it, after its own save was refused", async () => {
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens] } });
  const { answer, waiting, letThrough } = slowly(saved);
  renderInPaseo(<SettingsScreen {...surfaceProps} />, answer, offering(claude));
  await write("lens", "Name", "Speed");
  await waitFor(() => expect(waiting).toHaveLength(1));
  await turn("lens");
  await saveElsewhere(saved);

  await letThrough();
  await letThrough();
  await whenSaved("lens", true);
  expect((await textField("lens", "Name")).value).toBe("Speed");
  expect(saved.values.review.custom).toEqual([{ ...lens, name: "Speed", isOn: true, row: onClaude }]);
  expect(screen.queryByText("The last change was not saved")).toBeNull();
});

test("what is typed is saved with the next field that is left, after its own save was refused", async () => {
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens] } });
  const { answer, waiting, letThrough } = slowly(saved);
  renderInPaseo(<SettingsScreen {...surfaceProps} />, answer, offering(claude));
  await write("lens", "Name", "Speed");
  await waitFor(() => expect(waiting).toHaveLength(1));
  await write("lens", "Prompt", "Look for slow loops.");
  await saveElsewhere(saved);

  await letThrough();
  await letThrough();
  const typed = { ...lens, name: "Speed", prompt: "Look for slow loops." };
  await waitFor(() => expect(saved.values.review.custom).toEqual([{ ...typed, isOn: false, row: null }]));
  expect(screen.queryByText("The last change was not saved")).toBeNull();
});

// React tells no field that it is left when the whole screen goes away.
test("what is typed is saved when the human leaves the settings from the field", async () => {
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens] } });
  renderInPaseo(<Leavable />, saved.answer, offering(claude));
  await typeIn("lens", "Prompt", "Look for slow loops.");
  await press("Leave");
  await waitFor(() => expect(saved.values.review.custom[0]?.prompt).toBe("Look for slow loops."));
  await press("Open");
  expect((await textField("lens", "Prompt")).value).toBe("Look for slow loops.");
});

test("leaving the settings with nothing new saves nothing", async () => {
  const saved = store({ rows: { default: onClaude } });
  renderInPaseo(<Leavable />, saved.answer, offering(claude));
  await row("skills");
  await press("Leave");
  await act(async () => {});
  expect(saved.answer).toHaveBeenCalledExactlyOnceWith("settings.settings.read", {});
});

// The press waits for the save before it, and what was typed since for none.
test("what waits for a save is saved after it, also when the human has left the settings", async () => {
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens] } });
  const { answer, waiting, letThrough } = slowly(saved);
  renderInPaseo(<Leavable />, answer, offering(claude));
  await press("Add a custom reviewer");
  await waitFor(() => expect(waiting).toHaveLength(1));
  await typeIn("lens", "Name", "Speed");
  await nameDirectory("/home/ada/skills");
  await press("Leave");
  await letThrough();
  await letThrough();
  await waitFor(() => expect(saved.values.skillsDirectory).toBe("/home/ada/skills"));
  expect(saved.values.review.custom).toMatchObject([{ name: "Speed" }, { name: "" }]);
});

// Each save carries the whole document, and Paseo refuses the second of two with the same revision.
test("what is pressed in settings that were opened again waits for what was typed before", async () => {
  toast.error.mockClear();
  const saved = store({ rows: { default: onClaude }, review: { custom: [lens] } });
  const { answer, waiting, letThrough } = slowly(saved);
  renderInPaseo(<Leavable />, answer, offering(claude));
  await typeIn("lens", "Prompt", "Look for slow loops.");
  await press("Leave");
  await press("Open");
  await waitFor(() => expect(waiting).toHaveLength(1));
  await press("More parallel conversations");
  await letThrough();
  await letThrough();
  await waitFor(() => expect(saved.values.parallelConversations).toBe(3));
  expect(saved.values.review.custom[0]?.prompt).toBe("Look for slow loops.");
  expect(screen.queryByText("The last change was not saved")).toBeNull();
  expect(toast.error).not.toHaveBeenCalled();
});

test("says so also when the settings could not be loaded again before the human left them", async () => {
  toast.error.mockClear();
  const saved = store({ rows: { default: onClaude } });
  let isAway = false;
  const answer = async (method: string, input: unknown) => {
    if (isAway) throw new Error("Connection lost");
    return saved.answer(method, input);
  };
  renderInPaseo(<Leavable />, answer, offering(claude));
  await directoryField();
  isAway = true;
  await nameDirectory("/home/ada/skills");
  await screen.findByText("The last change was not saved");
  await press("Reload");
  await screen.findByText("Could not load the settings");
  await press("Leave");
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Your last change to the settings was not saved."),
  );
});

test("says so when what was typed could not be saved after the human had left the settings", async () => {
  toast.error.mockClear();
  const saved = store({ rows: { default: onClaude } });
  const answer = async (method: string, input: unknown) => {
    if (method === "settings.settings.write") throw new Error("The disk is full");
    return saved.answer(method, input);
  };
  renderInPaseo(<Leavable />, answer, offering(claude));
  await typeIn("skills", "Directory of your own", "/home/ada/skills");
  await press("Leave");
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Your last change to the settings was not saved."),
  );
});
