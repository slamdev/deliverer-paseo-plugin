import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { onTestFinished } from "vitest";
import { type Reason, runSubscription, startRunRpc } from "../../shared/run";
import { readOwnSkills } from "../../server/skills";
import bundled from "../../server/skills.generated.json";
import type { Agent } from "./stand-in/agents";
import type { Paseo } from "./stand-in/paseo";
import { expect, fake, git, test } from "./test";

const SKILLS = {
  engineering: [
    "wayfinder",
    "to-spec",
    "to-tickets",
    "implement-spec",
    "implement",
    "pr",
    "domain-modeling",
    "prototype",
    "research",
    "tdd",
    "codebase-design",
    "code-review",
  ],
  productivity: ["grilling"],
};

// A directory of the human's own beside the project, named in the settings. It is no Git repository.
function ownSkills(paseo: Paseo) {
  const directory = path.join(paseo.dataDir, "../my-skills");
  const write = (file: string, text: string) => {
    const target = path.join(directory, "skills", file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  for (const [group, names] of Object.entries(SKILLS)) {
    for (const name of names) write(`${group}/${name}/SKILL.md`, `---\nname: ${name}\n---\n\nMy own ${name}\n`);
  }
  paseo.settings = { rows: { default: fake }, skillsDirectory: directory };
  const remove = (file: string) => rmSync(path.join(directory, file), { recursive: true });
  return { directory, write, remove };
}

async function start(paseo: Paseo, workspaceId: string): Promise<Reason[]> {
  const { reasons } = await paseo.plugin.call(startRunRpc, { workspaceId, work: "Book a table" });
  return reasons;
}

// Reports what Refine produced and ends its turn, which starts Spec.
async function startSpec(paseo: Paseo): Promise<Agent> {
  const refine = await paseo.waitForAgent("Refine");
  const briefing = "https://github.com/slamdev/booking/issues/7";
  expect((await refine.callTool("deliverer_report", { briefing })).isError).toBeFalsy();
  refine.endTurn();
  return paseo.waitForAgent("Spec");
}

const skill = async (agent: Agent, name: string, file?: string) =>
  (await agent.callTool("deliverer_skill", { name, file })).text;

const stages = (paseo: Paseo, workspaceId: string) =>
  paseo.plugin.watch(runSubscription, { workspaceId }).events.at(-1)?.run?.stages ?? [];

// What is written here after the start would be the skills of the next run.
test("a run keeps the skills that the human's directory had at its start", async ({ paseo, workspaceId }) => {
  const own = ownSkills(paseo);
  own.write("engineering/tdd/SKILL.md", "Test first, see [good tests](tests.md)");
  own.write("engineering/tdd/tests.md", "Short ones");
  expect(await start(paseo, workspaceId)).toEqual([]);
  const refine = await paseo.waitForAgent("Refine");
  expect(refine.created.prompt).toMatch(/^My own wayfinder\n\n---\n\n# This run/);

  own.write("engineering/tdd/SKILL.md", "Test last");
  own.write("engineering/to-spec/SKILL.md", "Changed");
  expect(await skill(refine, "tdd")).toBe("Test first, see [good tests](tests.md)");
  own.remove("");
  expect(await skill(refine, "tdd", "tests.md")).toBe("Short ones");

  paseo.settings = { rows: { default: fake } };
  await paseo.reloadPlugin();
  const spec = await startSpec(paseo);
  expect(spec.created.prompt).toMatch(/^My own to-spec\n\n---\n\n/);
  expect(await skill(spec, "grilling")).toBe("My own grilling");
});

test("the Run tab hears for each stage which directory its skills came from", async ({ paseo, workspaceId }) => {
  const { directory } = ownSkills(paseo);
  await start(paseo, workspaceId);
  await startSpec(paseo);
  const from = { from: "directory", directory };
  expect(stages(paseo, workspaceId).slice(0, 2)).toMatchObject([
    { agents: [{ skills: from }] },
    { agents: [{ skills: from }] },
  ]);
});

test("a changed source applies from the next run", async ({ paseo, workspaceId }) => {
  await start(paseo, workspaceId);
  ownSkills(paseo);
  const spec = await startSpec(paseo);
  expect(spec.created.prompt).not.toContain("My own");

  const directory = path.join(paseo.dataDir, "../other");
  git(paseo.workspace(workspaceId).directory, "worktree", "add", "--quiet", "-b", "other", directory);
  paseo.workspaces.push({ id: "wks_2", directory });
  await start(paseo, "wks_2");
  await expect.poll(() => paseo.agents.at(-1)?.workspaceId).toBe("wks_2");
  expect(paseo.agents.at(-1)?.created.prompt).toMatch(/^My own wayfinder/);
});

// Without a copy, the tried skills would do the work and nobody would notice.
test("a stage fails when the run's copy of the skills is gone", async ({ paseo, workspaceId }) => {
  ownSkills(paseo);
  await start(paseo, workspaceId);
  const refine = await paseo.waitForAgent("Refine");
  const copies = path.join(paseo.dataDir, "skills");
  for (const file of readdirSync(copies)) rmSync(path.join(copies, file));
  await refine.callTool("deliverer_report", { briefing: "https://github.com/slamdev/booking/issues/7" });
  refine.endTurn();
  await expect
    .poll(() => stages(paseo, workspaceId)[1]?.agents)
    .toMatchObject([
      { created: false, failure: [{ title: "Its start failed", detail: expect.stringContaining("no such file") }] },
    ]);
  expect(paseo.agents).toHaveLength(1);
});

test("a start names every skill and linked file that the directory lacks", async ({ paseo, workspaceId }) => {
  const own = ownSkills(paseo);
  own.remove("skills/engineering/wayfinder");
  own.remove("skills/productivity");
  // Only a child agent of Settle asks for `implement`.
  own.remove("skills/engineering/implement");
  own.write("engineering/tdd/SKILL.md", "See [good tests](tests.md)");
  expect(await start(paseo, workspaceId)).toEqual([
    {
      title: "Skills are missing",
      detail: `The skills source, “${own.directory}”, lacks these files: skills/engineering/wayfinder/SKILL.md, skills/engineering/implement/SKILL.md, skills/productivity/grilling/SKILL.md, skills/engineering/tdd/tests.md (linked from SKILL.md). Add them, or name another directory.`,
      inSettings: true,
    },
  ]);
  expect(paseo.agents).toEqual([]);
  expect(paseo.plugin.watch(runSubscription, { workspaceId }).events).toEqual([{ run: null }]);
});

test("a start needs the directory of the skills source", async ({ paseo, workspaceId }) => {
  const own = ownSkills(paseo);
  own.remove("");
  expect(await start(paseo, workspaceId)).toEqual([
    {
      title: "The directory of the skills source is missing",
      detail: expect.stringContaining(`“${own.directory}”`),
      inSettings: true,
    },
  ]);
  expect(paseo.agents).toEqual([]);
});

// The human named a folder inside the checkout, or something else entirely.
test("a start needs the directory to be laid out like Matt Pocock's repository", async ({ paseo, workspaceId }) => {
  const own = ownSkills(paseo);
  own.remove("skills");
  expect(await start(paseo, workspaceId)).toEqual([
    {
      title: "Skills are missing",
      detail: expect.stringContaining(`“${own.directory}” has no folder “skills”`),
      inSettings: true,
    },
  ]);
});

// It would be looked for wherever Paseo was started.
test("a start needs the full path of the directory", async ({ paseo, workspaceId }) => {
  paseo.settings = { rows: { default: fake }, skillsDirectory: "~/skills" };
  expect(await start(paseo, workspaceId)).toEqual([
    {
      title: "The directory of the skills source is missing",
      detail: expect.stringMatching(/“~\/skills”.*full path/),
      inSettings: true,
    },
  ]);
});

// The installed version's skills are in its bundle, so changing that is what an update does to them.
function updateSkills(): void {
  const before = structuredClone(bundled);
  onTestFinished(() => void Object.assign(bundled, before));
  const skills = structuredClone(bundled.skills);
  for (const files of Object.values(skills)) files["SKILL.md"] = files["SKILL.md"].replace("---\n\n", "---\n\nNewer. ");
  Object.assign(bundled, { commit: "f".repeat(40), date: "2027-01-02", skills });
}

test("an agent keeps its skills over an update of the plugin, also for child agents, and the next stage gets the new ones", async ({
  paseo,
  workspaceId,
}) => {
  const { commit, date } = bundled;
  await start(paseo, workspaceId);
  const refine = await paseo.waitForAgent("Refine");
  const before = await skill(refine, "grilling");
  await paseo.stopPlugin();
  updateSkills();
  await paseo.startPlugin();
  await refine.open("refresh");
  expect(await skill(refine, "grilling")).toBe(before);
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  expect(await skill(child, "grilling")).toBe(before);

  const spec = await startSpec(paseo);
  expect(spec.created.prompt).toMatch(/^Newer\. /);
  expect(await skill(spec, "grilling")).toBe(`Newer. ${before}`);
  expect(await skill(refine, "grilling")).toBe(before);
  expect(stages(paseo, workspaceId).slice(0, 2)).toMatchObject([
    { agents: [{ skills: { from: "tried", commit, date } }] },
    { agents: [{ skills: { from: "tried", commit: "f".repeat(40), date: "2027-01-02" } }] },
  ]);
});

test("links to folders, with escaped characters and in angle brackets name what is there", async ({ paseo }) => {
  const own = ownSkills(paseo);
  const skill = path.join(own.directory, "skills/engineering/tdd");
  mkdirSync(path.join(skill, "examples"));
  writeFileSync(path.join(skill, "good tests.md"), "Good tests");
  writeFileSync(
    path.join(skill, "SKILL.md"),
    "[1](examples/) [2](examples) [3](good%20tests.md) [4](<good tests.md>) [5](/etc/hosts) [6](#top) [7](mailto:a@b.c)",
  );
  const { skills, reasons } = readOwnSkills(own.directory);
  expect(reasons).toEqual([]);
  expect(skills.tdd).toHaveProperty(["good tests.md"], "Good tests");
});
