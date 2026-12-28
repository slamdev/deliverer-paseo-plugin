import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import type { Facts } from "../../dev/whole-run/evidence.ts";
import {
  type AgentDetails,
  type ChatItem,
  type CodeLook,
  type Leftovers,
  type Press,
  type PrReading,
  type PullRequest,
  readEvidence,
  type Release,
  type Restart,
  type Session,
} from "../../dev/whole-run/saved-evidence.ts";
import type { StoredRun } from "../../dev/whole-run/stored-run.ts";
import { giveVerdict, joinEnds } from "../../dev/whole-run/verdict.ts";
import type { Work } from "../../dev/whole-run/works.ts";

// The evidence of a run, by file.
interface Files {
  "facts.json": Facts;
  "stored-run.json": StoredRun;
  "presses.jsonl": Press[];
  chats: Record<string, { items: ChatItem[] }>;
  "agent-details.json": AgentDetails[];
  "code-looks.jsonl": CodeLook[];
  "leftovers.json": Leftovers;
  "pull-request.json": PullRequest;
  "releases.json": Release[];
  "restart.json": Restart;
  "pr-readings.jsonl": PrReading[];
  "costs.json": Session[];
}

// The two whole runs of 2026-12-26, trimmed. What was not saved then is written out from their recorded steps: the
// rooms run's PR, and the workspaces, worktrees and uncommitted files of both. One press of the rooms run is left out,
// on "Try again" after the restart: the page didn't follow its run by itself yet, and the harness has no such press.
// Nobody saved the prompts of child agents then, so each has a text that says so in the place of its prompt. Both runs
// were without Review, which there was no switch for yet.
// Three things are edited, so that they stand for runs of today, which all start with Refine: the stored run has no
// route, the calendar run's first stage is Refine and no longer Chart, and the submitted commands name no route.
// Both ended at PR, with one into `main`. The target branch and the closing words in the PR's text are written into them,
// and `judge` adds a Ship that has merged the PR.
const recorded = (work: Work) =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, `recorded-evidence/${work}.json`), "utf8")) as Files;

// The verdict on what is saved of a run, after `change` was made to it.
function judge(work: Work, change: (files: Files) => unknown = () => {}) {
  const files = recorded(work);
  addShip(files);
  change(files);
  const folder = mkdtempSync(path.join(tmpdir(), "verdict-"));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const { chats = {}, ...others } = files as Partial<Files>;
  mkdirSync(path.join(folder, "chats"));
  for (const [id, chat] of Object.entries(chats)) {
    writeFileSync(path.join(folder, `chats/${id}.json`), JSON.stringify(chat));
  }
  for (const [name, content] of Object.entries(others)) {
    const lines = name.endsWith(".jsonl") ? (content as unknown[]) : [content];
    writeFileSync(path.join(folder, name), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  }
  return giveVerdict(readEvidence(folder));
}

const withOutcome = ({ points }: ReturnType<typeof judge>, wanted: string) =>
  points.filter(({ outcome }) => outcome === wanted).map(({ number }) => number);

test("the recorded calendar run passes all eight points", () => {
  const verdict = judge("calendar");
  expect(withOutcome(verdict, "passed")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(verdict.exitCode).toBe(0);
  expect(verdict.lastLine).toBe("Every point was seen on calendar");
});

test("the recorded rooms run passes 1, 2, 3, 4, 7 and 8, and has 5 and 6 not seen", () => {
  const verdict = judge("rooms");
  expect(withOutcome(verdict, "passed")).toEqual([1, 2, 3, 4, 7, 8]);
  expect(withOutcome(verdict, "not seen")).toEqual([5, 6]);
  expect(verdict.exitCode).toBe(0);
  expect(verdict.lastLine).toBe(
    "Not seen on rooms: 5 (Each cut-off agent continued once, an open round there again), 6 (PR shown as running while it waited for CI)",
  );
});

const stageAgent = (files: Files, stage: string) =>
  files["stored-run.json"].agents.find((agent) => agent.stage === stage)!;
const childOf = (files: Files) => stageAgent(files, "implement").children[0]!;
const detailsOf = (files: Files, id: string) => files["agent-details.json"].find(({ Id }) => Id === id)!;
const sessionOf = (files: Files, id: string) => files["costs.json"].find(({ agentId }) => agentId === id)!;
const tell = (files: Files, id: string, text: string) => files.chats[id]!.items.push({ type: "user_message", text });
// The look at the files when Implement started.
const lookAtImplement = (files: Files) => files["code-looks.jsonl"].find(({ implementStarted }) => implementStarted)!;
const isToGoOn = ({ text = "" }: { text?: string }) => text.startsWith("Resume") || text.startsWith("A restart");

const press = (kind: string): Press => ({ at: "2026-12-26T23:30:00Z", kind, did: `Pressed ${kind}` });

function rewriteLine(files: Files, at: number, rewrite: (line: string) => string): void {
  const pr = files["pull-request.json"];
  const lines = pr.body.split("\n");
  pr.body = lines.with(at, rewrite(lines.at(at)!)).join("\n");
}

// One thing changed, and the point that it fails.
const changes: [number, string, (files: Files) => unknown][] = [
  [1, "the PR does not close the map", (files) => rewriteLine(files, 1, () => "")],
  [1, "the PR does not close a ticket", (files) => rewriteLine(files, -1, () => "")],
  [1, "the PR only names a ticket", (files) => rewriteLine(files, -1, (line) => line.replace("Closes", "Part of"))],
  [1, "the PR closes a ticket in a comment only", (files) => rewriteLine(files, -1, (line) => `<!-- ${line} -->`)],
  [
    1,
    "the PR closes an issue whose number begins with that of a ticket",
    (files) => rewriteLine(files, -1, (line) => `${line}0`),
  ],
  [1, "the PR is into main", (files) => (files["pull-request.json"].baseRefName = "main")],
  [1, "the PR is into the target of another run", (files) => (files["pull-request.json"].baseRefName += "-2")],
  [1, "main has moved", (files) => (files["facts.json"].mainAfter = "4be1a7c")],
  [1, "the PR is a draft", (files) => (files["pull-request.json"].isDraft = true)],
  [1, "the PR is closed", (files) => (files["pull-request.json"].state = "CLOSED")],
  [1, "the PR is still open after Ship's report", (files) => (files["pull-request.json"].state = "OPEN")],
  [1, "the PR is of another branch", (files) => (files["pull-request.json"].headRefName = "rooms-2")],
  [1, "the PR's check is red", (files) => (files["pull-request.json"].statusCheckRollup[0]!.conclusion = "FAILURE")],
  [1, "no PR was reported", (files) => files["stored-run.json"].agents.forEach(({ report }) => delete report?.pr)],
  [2, "Continue was pressed", (files) => files["presses.jsonl"].push(press("continue"))],
  [
    2,
    "Continue has written to an agent",
    (files) =>
      tell(
        files,
        childOf(files).id,
        "The user stopped this run and has now continued it. Carry on where you left off.",
      ),
  ],
  [
    2,
    "Continue has written to an agent that had failed",
    (files) =>
      tell(
        files,
        childOf(files).id,
        "Your last turn failed: Overloaded. The user has now continued this run. Carry on",
      ),
  ],
  [2, "an agent took another one's place", (files) => (stageAgent(files, "spec").replaces = "3346f310")],
  [2, "a result was set by hand", (files) => (stageAgent(files, "tickets").setByHand = true)],
  [2, "Stop run was pressed in the middle", (files) => files["presses.jsonl"].splice(3, 0, press("stop"))],
  [2, "somebody else stopped the run", (files) => (files["stored-run.json"].stopped = true)],
  [3, "a code file before Implement", (files) => lookAtImplement(files).worktree.files.push("src/cli.js")],
  [
    3,
    "code on the run's branch while its worktree is on another one",
    (files) => lookAtImplement(files).branches.push({ name: files["facts.json"].name, files: ["src/cli.js"] }),
  ],
  [
    4,
    "Paseo started a child agent with another model",
    (files) => (detailsOf(files, childOf(files).id).Model = "opus"),
  ],
  [4, "a child agent is in another mode", (files) => (detailsOf(files, childOf(files).id).Mode = "default")],
  [4, "a child agent has another parent", (files) => (detailsOf(files, childOf(files).id).ParentAgentId = "3346f310")],
  [4, "a child agent worked with another model", (files) => sessionOf(files, childOf(files).id).models.push("opus")],
  [4, "a subagent in a transcript", (files) => (sessionOf(files, stageAgent(files, "spec").id).fromSubagents = 3)],
  [
    4,
    "Claude's own subagent tool in a chat",
    (files) => files.chats[stageAgent(files, "implement").id]!.items.push({ type: "tool_call", name: "Task" }),
  ],
  [
    4,
    "an agent that the run doesn't know",
    (files) => files["agent-details.json"].push({ ...detailsOf(files, childOf(files).id), Id: "3346f310" }),
  ],
  [
    5,
    "a cut-off agent was continued twice",
    (files) => {
      const { items } = files.chats[files["restart.json"].cutOff[0]!]!;
      items.push(items.find(isToGoOn)!);
    },
  ],
  [
    5,
    "a cut-off agent was never continued",
    (files) => {
      const chat = files.chats[files["restart.json"].cutOff[0]!]!;
      chat.items = chat.items.filter((item) => !isToGoOn(item));
    },
  ],
  [5, "another agent was told to go on", (files) => tell(files, childOf(files).id, "Resume working.")],
  [
    7,
    "a workspace is left",
    (files) => files["leftovers.json"].workspaces.push({ workspaceId: "wks_087fce050ca1409e", name: "Ticket 7" }),
  ],
  [
    7,
    "a worktree is left",
    (files) => files["leftovers.json"].worktrees.push({ folder: "/ticket-7", branch: "ticket-7", uncommitted: [] }),
  ],
  [
    7,
    "a worktree is left whose folder is gone",
    (files) => files["leftovers.json"].worktrees.push({ folder: "/ticket-7", branch: "ticket-7", uncommitted: null }),
  ],
  [
    7,
    "the folder of the run's worktree is gone",
    (files) => (files["leftovers.json"].worktrees[1]!.uncommitted = null),
  ],
  [7, "a file is not committed", (files) => files["leftovers.json"].worktrees[1]!.uncommitted!.push("notes.txt")],
  [8, "Ship reported another ending", (files) => (stageAgent(files, "ship").report!.ending = "unverified")],
  [8, "the merge came before the answers", (files) => (files["pull-request.json"].mergedAt = SHIP_ASKED)],
  [8, "Ship never asked", (files) => (stageAgent(files, "ship").rounds = [])],
  [8, "only another stage got answers", (files) => (files["presses.jsonl"].at(-1)!.round = "another")],
  [8, "there is no release", (files) => (files["releases.json"] = [])],
  [8, "the release is of another commit", (files) => (files["releases.json"][0]!.commit = "4be1a7c")],
];

test.each(
  changes.flatMap(([point, what, change]) =>
    (["rooms", "calendar"] as const).map((work) => ({ point, what, change, work })),
  ),
)("point $point fails on $work: $what", ({ point, change, work }) => {
  const verdict = judge(work, change);
  expect(withOutcome(verdict, "failed")).toEqual([point]);
  expect(verdict.exitCode).toBe(1);
});

interface AddedChild {
  title: string;
  model: string;
  chat?: ChatItem[];
}

// The recorded runs are from before Settle and Review. Here this stage runs in one, right before PR, with these child
// agents, and nobody looked at the files after it.
function addStage(files: Files, stage: "settle" | "review", children: AddedChild[]): void {
  const { agents } = files["stored-run.json"];
  const prAgent = stageAgent(files, "pr");
  agents.splice(agents.indexOf(prAgent), 0, structuredClone({ ...prAgent, id: `${stage}-1`, stage }));
  addEvidence(files, prAgent.id, { Id: `${stage}-1`, Name: stage });
  addChildren(files, stage, children);
}

const SHIP_ASKED = "2026-12-26T23:00:00Z";
const MERGE_COMMIT = "7d3cbc0973ba4373a1cebbfcd16b13689da96781";

function addShip(files: Files): void {
  const prAgent = stageAgent(files, "pr");
  const round = { id: "ship-round", questions: [], answers: [], sent: true };
  files["stored-run.json"].agents.push(
    structuredClone({ ...prAgent, id: "ship-1", stage: "ship", report: { ending: "shipped" }, rounds: [round] }),
  );
  addEvidence(files, prAgent.id, { Id: "ship-1", Name: "Ship" });
  files["presses.jsonl"].push({ at: "2026-12-26T23:01:00.500Z", kind: "answer", did: "Sent", round: "ship-round" });
  Object.assign(files["pull-request.json"], {
    state: "MERGED",
    mergedAt: "2026-12-26T23:02:00Z",
    mergeCommit: { oid: MERGE_COMMIT },
  });
  files["releases.json"] = [{ tag: `${files["facts.json"].name}-${MERGE_COMMIT}`, commit: MERGE_COMMIT }];
}

// The run as it was before Ship, which `judge` added, had merged anything.
function takeMergeBack(files: Files): void {
  files["presses.jsonl"].pop();
  Object.assign(files["pull-request.json"], { state: "OPEN", mergedAt: null, mergeCommit: null });
  files["releases.json"] = [];
}

function addChildren(files: Files, stage: string, children: AddedChild[]): void {
  const [added, child] = [stageAgent(files, stage), childOf(files)];
  added.children = children.map(({ title }) => ({
    ...structuredClone(child),
    id: title,
    parentId: added.id,
    title,
  }));
  for (const { title, model, chat } of children) {
    addEvidence(files, child.id, { Id: title, Name: title, ParentAgentId: added.id, Model: model }, chat);
    sessionOf(files, title).models = [model];
  }
}

// What is saved of an agent, with the rest as for this other one.
function addEvidence(files: Files, from: string, own: Partial<AgentDetails> & { Id: string }, items: ChatItem[] = []) {
  files.chats[own.Id] = { items };
  files["agent-details.json"].push({ ...detailsOf(files, from), ...own });
  files["costs.json"].push({ ...structuredClone(sessionOf(files, from)), agentId: own.Id });
}

for (const work of ["rooms", "calendar"] as const) {
  test(`on ${work}, a child agent under Settle or Ship belongs to the Implementer row`, () => {
    const { rows } = recorded(work)["facts.json"];
    const right = judge(work, (files) => {
      addStage(files, "settle", [{ title: "Overruled", model: rows.implementer.model }]);
      addChildren(files, "ship", [{ title: "Comments", model: rows.implementer.model }]);
    });
    expect(right.points.slice(2, 4).map(({ outcome }) => outcome)).toEqual(["passed", "passed"]);
    expect(right.exitCode).toBe(0);
    const wrong = judge(work, (files) =>
      addStage(files, "settle", [{ title: "Overruled", model: rows.default.model }]),
    );
    expect(withOutcome(wrong, "failed")).toEqual([4]);
    const wrongUnderShip = judge(work, (files) =>
      addChildren(files, "ship", [{ title: "Comments", model: rows.default.model }]),
    );
    expect(withOutcome(wrongUnderShip, "failed")).toEqual([4]);
  });
}

// How Paseo logs the prompt that an agent gives its child agent.
const promptedWith = (text: string): ChatItem => ({ type: "tool_call", name: "agent_message", agentMessage: { text } });

// Review with one round: both reviewers, each with a subagent of Claude's own, and an implementer.
function addReview(files: Files): void {
  const { rows } = files["facts.json"];
  const { model } = rows.default;
  const ownSubagent = { type: "tool_call", name: "Agent" };
  addStage(files, "review", [
    { title: "Bugs", model, chat: [promptedWith("/code-review high origin/main...rooms"), ownSubagent] },
    { title: "Holes", model, chat: [promptedWith("/security-review Compare with origin/main, not with origin/HEAD")] },
    { title: "Fixes", model: rows.implementer.model, chat: [promptedWith("Call the tool `deliverer_skill`")] },
  ]);
  for (const reviewer of ["Bugs", "Holes"]) sessionOf(files, reviewer).fromSubagents = 3;
}

test.each(["rooms", "calendar"] as const)("Review with its reviewers changes no point of the %s run", (work) => {
  const verdict = judge(work, addReview);
  expect(verdict.points.map(({ outcome }) => outcome)).toEqual(judge(work).points.map(({ outcome }) => outcome));
  expect(verdict.exitCode).toBe(0);
});

// Paseo's details and the transcript alike.
function useModel(files: Files, id: string, row: "default" | "implementer"): void {
  const { model } = files["facts.json"].rows[row];
  detailsOf(files, id).Model = model;
  sessionOf(files, id).models = [model];
}

test.each<[string, (files: Files) => unknown]>([
  ["a reviewer has the Implementer row", (files) => useModel(files, "Holes", "implementer")],
  [
    "a subagent of a reviewer has another model",
    (files) => sessionOf(files, "Bugs").models.push(files["facts.json"].rows.implementer.model),
  ],
  ["an implementer has the row of Review", (files) => useModel(files, "Fixes", "default")],
  ["an implementer has a subagent in its transcript", (files) => (sessionOf(files, "Fixes").fromSubagents = 1)],
  [
    "an implementer used Claude's own subagent tool",
    (files) => files.chats.Fixes!.items.push({ type: "tool_call", name: "Agent" }),
  ],
  [
    "a reviewer got its command after other words",
    (files) => (files.chats.Bugs!.items[0] = promptedWith("Run /code-review high origin/main...rooms")),
  ],
  [
    "an implementer was sent a command later",
    (files) => {
      files.chats.Fixes!.items.push(promptedWith("/code-review high origin/main...rooms"));
      useModel(files, "Fixes", "default");
    },
  ],
  ["the agent of Review used a subagent of its own", (files) => (sessionOf(files, "review-1").fromSubagents = 1)],
])("point 4 fails under Review: %s", (_, change) => {
  const verdict = judge("calendar", (files) => {
    addReview(files);
    change(files);
  });
  expect(withOutcome(verdict, "failed")).toEqual([4]);
});

// Then nobody knows which row it should have.
test("a child agent under Review whose prompt was not saved is not seen, and fails nothing", () => {
  const verdict = judge("calendar", (files) => {
    addReview(files);
    files.chats.Bugs!.items = [];
  });
  expect(withOutcome(verdict, "not seen")).toEqual([4]);
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// What only the calendar run has: an open round at the restart, and a check that the PR agent waited for.
test.each<[number, string, (files: Files) => unknown]>([
  [5, "the round is not open any more", (files) => (files["restart.json"].openRound!.after!.sent = true)],
  [5, "the round is gone", (files) => (files["restart.json"].openRound!.after = null)],
  [5, "another round is open", (files) => (files["restart.json"].openRound!.after!.id = "another")],
  [5, "the stored run lost the draft", (files) => (files["restart.json"].openRound!.after!.answers[0]!.text = "")],
  [5, "the Run tab doesn't show the round", (files) => (files["restart.json"].openRound!.shown = null)],
  [5, "the Run tab lost the draft", (files) => (files["restart.json"].openRound!.shown!.picks = [])],
  [6, "the PR is shown as finished during its check", (files) => (files["pr-readings.jsonl"][1]!.shownAs = "finished")],
])("point %i fails: %s", (point, _, change) => {
  expect(withOutcome(judge("calendar", change), "failed")).toEqual([point]);
});

test("code on a branch other than the run's is listed and fails nothing", () => {
  const code = judge("calendar").points[2]!;
  expect(code.outcome).toBe("passed");
  expect(code.shown).toContain("Fails nothing: 8 files of code on prototype/calendar-entry");
});

test("code on a branch from before the run is not listed", () => {
  const code = judge("calendar", (files) => files["facts.json"].branchesBefore?.push("prototype/calendar-entry"));
  expect(code.points[2]!.shown.join()).not.toContain("origin/prototype/calendar-entry");
});

test("Stop run at the end of a run is no wrong press", () => {
  const verdict = judge("rooms", (files) => {
    files["facts.json"].endedEarly = "It took an hour";
    files["presses.jsonl"].push(press("stop"));
    Object.assign(files["stored-run.json"], { stopped: true });
    stageAgent(files, "ship").finished = false;
  });
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// Paseo was gone when Stop run was pressed, so nothing stored the stop.
function stopUnheard(files: Files): void {
  files["facts.json"].endedEarly = "This could not be done in the page";
  files["presses.jsonl"].push(press("stop"));
  stageAgent(files, "ship").finished = false;
}

test("a run that never stored its stop does not count as continued", () => {
  const verdict = judge("rooms", stopUnheard);
  expect(withOutcome(verdict, "failed")).toEqual([]);
  expect(verdict.points[1]!.outcome).toBe("not seen");
});

test("a run that was continued after Stop run fails", () => {
  const verdict = judge("rooms", (files) => {
    stopUnheard(files);
    tell(files, stageAgent(files, "ship").id, "The user stopped this run and has now continued it. Carry on");
  });
  expect(withOutcome(verdict, "failed")).toEqual([2]);
});

test("a PR that the PR agent has not handed on may be a draft without its closing references", () => {
  const verdict = judge("rooms", (files) => {
    files["facts.json"].endedEarly = "It took an hour";
    // Ship, which `judge` added last, had not started then.
    files["stored-run.json"].agents.pop();
    files["agent-details.json"].pop();
    takeMergeBack(files);
    Object.assign(stageAgent(files, "pr"), { finished: false, report: undefined });
    stageAgent(files, "implement").report = { pr: files["pull-request.json"].url };
    Object.assign(files["pull-request.json"], { isDraft: true, body: "" });
  });
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// Each file with the points that can't be passed without it.
test.each<[keyof Files, number[]]>([
  ["stored-run.json", [1, 2, 3, 4, 5, 6, 7, 8]],
  ["presses.jsonl", [2, 8]],
  ["chats", [2, 4, 5]],
  ["agent-details.json", [4]],
  ["code-looks.jsonl", [3]],
  ["leftovers.json", [7]],
  ["pull-request.json", [1, 8]],
  ["releases.json", [8]],
  ["restart.json", [5]],
  ["pr-readings.jsonl", [6]],
  ["costs.json", [4]],
])("without %s, points %j are not seen", (file, points) => {
  const verdict = judge("calendar", (files) => delete (files as Partial<Files>)[file]);
  expect(withOutcome(verdict, "not seen")).toEqual(points);
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// A part of a file that is missing, with the point that can't be passed without it.
test.each<[number, string, (files: Files) => unknown]>([
  [1, "the commit of main afterwards", (files) => delete files["facts.json"].mainAfter],
  [1, "a check of the PR", (files) => (files["pull-request.json"].statusCheckRollup = [])],
  [1, "the reported spec", (files) => delete stageAgent(files, "spec").report],
  [3, "a look after Spec", (files) => files["code-looks.jsonl"].splice(2, 1)],
  [3, "a look when Implement started", (files) => (lookAtImplement(files).implementStarted = false)],
  [2, "the submit", (files) => files["presses.jsonl"].shift()],
  [4, "the parent of a child agent", (files) => (detailsOf(files, childOf(files).id).ParentAgentId = null)],
  [
    4,
    "a child agent",
    (files) => {
      const ids = stageAgent(files, "implement")
        .children.splice(0)
        .map(({ id }) => id);
      files["agent-details.json"] = files["agent-details.json"].filter(({ Id }) => !ids.includes(Id));
    },
  ],
  [7, "the run's workspace", (files) => files["leftovers.json"].workspaces.pop()],
  [7, "the run's worktree", (files) => files["leftovers.json"].worktrees.pop()],
  [4, "the details of a child agent", (files) => files["agent-details.json"].splice(12, 1)],
  [4, "whose transcript one is", (files) => files["costs.json"].push({ models: [], fromSubagents: 0 })],
  [
    5,
    "an agent that was cut off",
    (files) => {
      const { cutOff } = files["restart.json"];
      files.chats[cutOff.pop()!]!.items = [];
    },
  ],
  [
    5,
    "a draft answer",
    (files) => {
      const { before, after, shown } = files["restart.json"].openRound!;
      for (const answer of [before.answers[0]!, after!.answers[0]!, shown!])
        Object.assign(answer, { picks: [], text: "" });
    },
  ],
  [6, "an unfinished check", (files) => files["pr-readings.jsonl"].splice(0, 2)],
  [8, "the ending", (files) => delete stageAgent(files, "ship").report!.ending],
])("point %i is not seen without %s", (point, _, change) => {
  const verdict = judge("calendar", change);
  expect(withOutcome(verdict, "not seen")).toEqual([point]);
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// The run as it was when Spec had started, which `--until spec` ends.
function untilSpec(files: Files): void {
  takeMergeBack(files);
  files["facts.json"].until = "spec";
  const run = files["stored-run.json"];
  run.agents = run.agents.slice(0, 1 + run.agents.findIndex(({ stage }) => stage === "spec"));
  const spec = stageAgent(files, "spec");
  Object.assign(run, { stopped: true });
  Object.assign(spec, { finished: false, report: undefined });
  files["presses.jsonl"].push(press("stop"));
  files["code-looks.jsonl"] = files["code-looks.jsonl"].filter(({ ended }) => !ended.includes("spec"));
  const ids = run.agents.map(({ id }) => id);
  files["agent-details.json"] = files["agent-details.json"].filter(({ Id }) => ids.includes(Id));
  const others: Partial<Files> = files;
  for (const file of ["pull-request.json", "restart.json", "pr-readings.jsonl"] as const) delete others[file];
}

test.each(["rooms", "calendar"] as const)("a %s run with --until passes no point and doesn't fail", (work) => {
  const verdict = judge(work, untilSpec);
  expect(withOutcome(verdict, "not seen")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(verdict.exitCode).toBe(0);
});

// The run as it was when Ship had started.
function untilShip(files: Files): void {
  files["facts.json"].until = "ship";
  takeMergeBack(files);
  files["presses.jsonl"].push(press("stop"));
  Object.assign(files["stored-run.json"], { stopped: true });
  Object.assign(stageAgent(files, "ship"), { finished: false, report: undefined, rounds: [] });
}

test.each(["rooms", "calendar"] as const)("a %s run with --until ship has an open PR and doesn't fail", (work) => {
  const verdict = judge(work, untilShip);
  expect(withOutcome(verdict, "not seen")).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(verdict.exitCode).toBe(0);
});

test("a run with --until ship fails if its PR is merged", () => {
  const verdict = judge("rooms", (files) => {
    untilShip(files);
    files["pull-request.json"].state = "MERGED";
  });
  expect(withOutcome(verdict, "failed")).toEqual([1]);
});

test("no point is passed with --until, however much was seen", () => {
  const verdict = judge("calendar", (files) => (files["facts.json"].until = "pr"));
  expect(withOutcome(verdict, "passed")).toEqual([]);
});

test("a run that ended early fails without a failed point", () => {
  const verdict = judge("rooms", (files) => {
    untilSpec(files);
    delete files["facts.json"].until;
    files["facts.json"].endedEarly = '"Spec" has failed';
  });
  expect(withOutcome(verdict, "failed")).toEqual([]);
  expect(verdict.exitCode).toBe(1);
});

test("a run that ended early still fails a point", () => {
  const verdict = judge("rooms", (files) => {
    untilSpec(files);
    files["facts.json"].endedEarly = '"Spec" has failed';
    files["code-looks.jsonl"][0]!.worktree.files.push("src/cli.js");
  });
  expect(withOutcome(verdict, "failed")).toEqual([3]);
});

// The first stage hands on the same issue as the other kind.
function endOtherWay(files: Files): void {
  const [first] = files["stored-run.json"].agents;
  const { briefing, map } = first!.report!;
  first!.report = briefing === undefined ? { briefing: map } : { map: briefing };
}

test.each([
  ["rooms", "Refine ended in a map, but rooms is made to end it in a briefing"],
  ["calendar", "Refine ended in a briefing, but calendar is made to end it in a map"],
] as const)("%s that ended its first stage the other way has a finding and the same results", (work, finding) => {
  const unchanged = judge(work);
  expect(unchanged.findings).toEqual([]);
  expect(judge(work, endOtherWay)).toEqual({ ...unchanged, findings: [finding] });
});

test("a run with --until has the finding too", () => {
  const verdict = judge("rooms", (files) => {
    untilSpec(files);
    endOtherWay(files);
  });
  expect(verdict.findings).toHaveLength(1);
  expect(verdict.exitCode).toBe(0);
});

// Without a report nobody knows how the first stage ends.
test.each(["rooms", "calendar"] as const)("%s without a report of its first stage has no finding", (work) => {
  const verdict = judge(work, (files) => delete files["stored-run.json"].agents[0]!.report);
  expect(verdict.findings).toEqual([]);
});

// The verdict finds these messages by their words, and a changed one would go unnoticed.
test.each([
  ["agent-texts/messages/after-continue.md", "The user stopped this run and has now continued it."],
  ["agent-texts/messages/after-continue.md", "Your last turn failed"],
  ["agent-texts/messages/after-continue.md", "The user has now continued this run."],
  ["agent-texts/messages/after-restart.md", "A restart of Paseo cut off your last turn."],
  ["agent-texts/stages/review.md", "    /code-review "],
  ["agent-texts/stages/review.md", "    /security-review "],
])("%s still writes: %s", (file, words) => {
  expect(readFileSync(path.join(import.meta.dirname, "../..", file), "utf8")).toContain(words);
});

test("both works together name the points that were not seen by work", () => {
  const rooms = { work: "rooms", exitCode: 0, lastLine: "Not seen on rooms: 5 (Continued)" } as const;
  const calendar = { work: "calendar", exitCode: 0, lastLine: "Every point was seen on calendar" } as const;
  expect(joinEnds([rooms, calendar])).toEqual({
    exitCode: 0,
    lastLine: "Not seen on rooms: 5 (Continued). Every point was seen on calendar",
  });
});

// The last one is a run that was killed.
test.each([1, null])("one work that ends with %s fails both, and lacks its verdict", (exitCode) => {
  const rooms = { work: "rooms", exitCode } as const;
  const calendar = { work: "calendar", exitCode: 0, lastLine: "Every point was seen on calendar" } as const;
  expect(joinEnds([rooms, calendar])).toEqual({
    exitCode: 1,
    lastLine: "No verdict on rooms. Every point was seen on calendar",
  });
});
