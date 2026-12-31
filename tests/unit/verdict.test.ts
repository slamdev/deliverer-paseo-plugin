import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import type { Facts } from "../../dev/whole-run/evidence.ts";
import {
  type AgentDetails,
  type AskedRound,
  type ChatItem,
  type CodeLook,
  type Leftovers,
  type Press,
  type PrReading,
  type PublishedSpec,
  type PullRequest,
  readEvidence,
  type Release,
  type Restart,
  type Session,
} from "../../dev/whole-run/saved-evidence.ts";
import type { StoredRun } from "../../dev/whole-run/stored-run.ts";
import { giveVerdict, joinEnds, type Outcome } from "../../dev/whole-run/verdict.ts";
import type { Work } from "../../dev/whole-run/works.ts";

// The evidence of a run, by file.
interface Files {
  "facts.json": Facts;
  "stored-run.json": StoredRun;
  "presses.jsonl": Press[];
  // Not in the recordings.
  "rounds.jsonl"?: AskedRound[];
  chats: Record<string, { items: ChatItem[] }>;
  "agent-details.json": AgentDetails[];
  "code-looks.jsonl": CodeLook[];
  "published-spec.json": PublishedSpec;
  "leftovers.json": Leftovers;
  "pull-request.json": PullRequest;
  "releases.json": Release[];
  "restart.json": Restart;
  "pr-readings.jsonl": PrReading[];
  "costs.json": Session[];
}

// Two whole runs of 2026-12-28, trimmed: rooms with Review, and calendar without it. Of the question rounds, only their
// ids are left, of each prompt its beginning, and of the PR's text its closing words. `<throwaway>` stands for a folder
// of the machine. Both are older than point 9, so the titles of their specs and workspaces are made up.
const recorded = (work: Work) =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, `recorded-evidence/${work}.json`), "utf8")) as Files;

// The verdict on what is saved of a run, after `change` was made to it.
function judge(work: Work, change: (files: Files) => unknown = () => {}) {
  const files = recorded(work);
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

test("the recorded calendar run passes all nine points", () => {
  const verdict = judge("calendar");
  expect(withOutcome(verdict, "passed")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(verdict.exitCode).toBe(0);
  expect(verdict.lastLine).toBe("Every point was seen on calendar");
});

test("the recorded rooms run passes all points but 5, which is not seen", () => {
  const verdict = judge("rooms");
  expect(withOutcome(verdict, "passed")).toEqual([1, 2, 3, 4, 6, 7, 8, 9]);
  expect(withOutcome(verdict, "not seen")).toEqual([5]);
  expect(verdict.exitCode).toBe(0);
  expect(verdict.lastLine).toBe("Not seen on rooms: 5 (Each cut-off agent continued once, an open round there again)");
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

const press = (kind: string): Press => ({ at: "2026-12-28T03:30:00Z", kind, did: `Pressed ${kind}` });

// Rewrites the closing words for this issue in the PR's text.
function rewriteClosing(files: Files, issue: string, rewrite: (line: string) => string): void {
  const pr = files["pull-request.json"];
  const closing = `Closes #${issue.split("/").at(-1)}`;
  expect(pr.body.split("\n")).toContain(closing);
  pr.body = pr.body
    .split("\n")
    .map((line) => (line === closing ? rewrite(line) : line))
    .join("\n");
}
const rewriteTicket = (files: Files, rewrite: (line: string) => string) =>
  rewriteClosing(files, stageAgent(files, "tickets").report!.tickets![0]!.reference, rewrite);

// Spec reports another title, and the workspace gets it.
function renameTo(files: Files, rewrite: (title: string) => string): void {
  const report = stageAgent(files, "spec").report!;
  report.title = rewrite(report.title!);
  files["leftovers.json"].workspaces[0]!.name = report.title;
}

// One thing changed, and the point that it fails.
const changes: [number, string, (files: Files) => unknown][] = [
  [
    1,
    "the PR does not close the briefing or map",
    (files) => {
      const { briefing, map } = stageAgent(files, "refine").report!;
      rewriteClosing(files, (briefing ?? map)!, () => "");
    },
  ],
  [1, "the PR does not close a ticket", (files) => rewriteTicket(files, () => "")],
  [1, "the PR only names a ticket", (files) => rewriteTicket(files, (line) => line.replace("Closes", "Part of"))],
  [1, "the PR closes a ticket in a comment only", (files) => rewriteTicket(files, (line) => `<!-- ${line} -->`)],
  [
    1,
    "the PR closes an issue whose number begins with that of a ticket",
    (files) => rewriteTicket(files, (line) => `${line}0`),
  ],
  [1, "the PR is into main", (files) => (files["pull-request.json"].baseRefName = "main")],
  [1, "the PR is into the target of another run", (files) => (files["pull-request.json"].baseRefName += "-2")],
  [1, "main has moved", (files) => (files["facts.json"].mainAfter = "4be1a7c")],
  [1, "the PR is a draft", (files) => (files["pull-request.json"].isDraft = true)],
  [1, "the PR is closed", (files) => (files["pull-request.json"].state = "CLOSED")],
  [1, "the PR is still open after Merge's report", (files) => (files["pull-request.json"].state = "OPEN")],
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
    (files) => {
      const { id } = childOf(files);
      files["agent-details.json"].push({ ...detailsOf(files, id), Id: "3346f310" });
      files["costs.json"].push({ ...sessionOf(files, id), agentId: "3346f310" });
    },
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
  [8, "Rollout reported another ending", (files) => (stageAgent(files, "rollout").report!.ending = "unverified")],
  [8, "Merge reported that the PR was closed", (files) => (stageAgent(files, "merge").report = { ending: "closed" })],
  [
    8,
    "the merge came before the answers",
    (files) => (files["pull-request.json"].mergedAt = files["facts.json"].submittedAt!),
  ],
  [
    8,
    "only Rollout got answers",
    (files) => (stageAgent(files, "rollout").rounds = stageAgent(files, "merge").rounds.splice(0)),
  ],
  [8, "Merge never asked", (files) => (stageAgent(files, "merge").rounds = [])],
  [8, "only another stage got answers", (files) => (files["presses.jsonl"].at(-1)!.round = "another")],
  [8, "there is no release", (files) => (files["releases.json"] = [])],
  [8, "the release is of another commit", (files) => (files["releases.json"][0]!.commit = "4be1a7c")],
  [9, "the workspace has another name", (files) => (files["leftovers.json"].workspaces[0]!.name = "Letters")],
  [9, "Spec reported no title", (files) => delete stageAgent(files, "spec").report!.title],
  [9, "the title keeps the prefix", (files) => renameTo(files, (title) => `Spec: ${title}`)],
  [9, "the title has the issue's number", (files) => renameTo(files, (title) => `${title} (#182)`)],
  [9, "the spec has another title", (files) => (files["published-spec.json"].title = "Spec: Letters")],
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

// Seconds after the merge, or before it if negative.
const aroundMerge = (files: Files, seconds: number) =>
  new Date(Date.parse(files["pull-request.json"].mergedAt!) + seconds * 1000).toISOString();

// Merge asks one more round, which the harness sees at once and answers 5 seconds later.
function askAgain(files: Files, seconds: number): void {
  const { rounds } = stageAgent(files, "merge");
  const id = `round-${rounds.length + 1}`;
  const at = aroundMerge(files, seconds + 5);
  rounds.push({ id, questions: [], answers: [], sent: true });
  files["presses.jsonl"].push({ ...press("answer"), at, round: id });
  (files["rounds.jsonl"] ??= []).push({ at, agent: "Merge", id, questions: [], calls: [], milliseconds: 5_000 });
}

test.each<[string, Outcome, (files: Files) => unknown]>([
  ["is answered before the merge", "passed", (files) => askAgain(files, -8)],
  ["is answered only after the merge", "failed", (files) => askAgain(files, -3)],
  [
    "is never answered",
    "failed",
    (files) => {
      askAgain(files, -3);
      files["presses.jsonl"].pop();
    },
  ],
  [
    "is taken back after the merge",
    "failed",
    (files) => {
      askAgain(files, -3);
      files["presses.jsonl"].pop();
      stageAgent(files, "merge").rounds.pop();
    },
  ],
  [
    "is asked anew and then answered before the merge",
    "passed",
    (files) => {
      askAgain(files, -12);
      files["presses.jsonl"].pop();
      stageAgent(files, "merge").rounds.pop();
      askAgain(files, -6);
    },
  ],
  ["comes after the merge", "passed", (files) => askAgain(files, 60)],
  // Nobody knows then whether it came before the merge.
  [
    "is answered after the merge, and nothing says when it was asked",
    "not seen",
    (files) => {
      askAgain(files, -3);
      delete files["rounds.jsonl"];
    },
  ],
])("a second round of Merge that %s: point 8 is %s", (_, outcome, change) => {
  for (const work of ["rooms", "calendar"] as const) expect(judge(work, change).points[7]!.outcome).toBe(outcome);
});

// A look at the check after Merge has pushed something.
const afterMergesPush: PrReading = {
  at: "2026-12-28T03:30:00Z",
  ended: ["implement", "settle", "pr"],
  checks: [{ name: "check", status: "IN_PROGRESS" }],
  shownAs: "finished",
};

test("an unfinished check after PR's end fails nothing, and doesn't show how PR waited", () => {
  const added = judge("calendar", (files) => files["pr-readings.jsonl"].push(afterMergesPush));
  expect(added.points[5]!.outcome).toBe("passed");
  const alone = judge("calendar", (files) => (files["pr-readings.jsonl"] = [afterMergesPush]));
  expect(alone.points[5]!.outcome).toBe("not seen");
});

test("a PR that is shown as finished before its end fails point 6", () => {
  const early = { ...afterMergesPush, ended: ["implement", "settle"] } satisfies PrReading;
  const verdict = judge("calendar", (files) => files["pr-readings.jsonl"].push(early));
  expect(withOutcome(verdict, "failed")).toEqual([6]);
});

// The run as it was before Merge had merged anything.
function takeMergeBack(files: Files): void {
  files["presses.jsonl"].pop();
  Object.assign(files["pull-request.json"], { state: "OPEN", mergedAt: null, mergeCommit: null });
  files["releases.json"] = [];
}

// The run as it was before these last stage agents had started.
function dropAgents(files: Files, count: number): void {
  const ids = files["stored-run.json"].agents.splice(-count).map(({ id }) => id);
  files["agent-details.json"] = files["agent-details.json"].filter(({ Id }) => !ids.includes(Id));
}

// Adds a child agent of this stage, with the evidence of an implementer and this model.
function addChild(files: Files, stage: string, model: string): void {
  const [added, child] = [stageAgent(files, stage), childOf(files)];
  const id = `child-of-${stage}`;
  added.children.push({ ...structuredClone(child), id, parentId: added.id, title: id });
  files.chats[id] = { items: [] };
  files["agent-details.json"].push({
    ...detailsOf(files, child.id),
    Id: id,
    Name: id,
    ParentAgentId: added.id,
    Model: model,
  });
  files["costs.json"].push({ ...sessionOf(files, child.id), agentId: id, models: [model] });
}

test.each(
  (["rooms", "calendar"] as const).flatMap((work) => (["settle", "merge"] as const).map((stage) => ({ work, stage }))),
)("on $work, a child agent under $stage belongs to the Implementer row", ({ work, stage }) => {
  const { rows } = recorded(work)["facts.json"];
  const right = judge(work, (files) => addChild(files, stage, rows.implementer.model));
  expect(right.points[3]!.outcome).toBe("passed");
  expect(right.exitCode).toBe(0);
  const wrong = judge(work, (files) => addChild(files, stage, rows.default.model));
  expect(withOutcome(wrong, "failed")).toEqual([4]);
});

// How Paseo logs the prompt that an agent gives its child agent.
const promptedWith = (text: string): ChatItem => ({ type: "tool_call", name: "agent_message", agentMessage: { text } });

// The child agents of Review in the rooms run: both reviewers and an implementer.
const BUGS = "Round 1: code-review";
const HOLES = "Round 1: security-review";
const FIXES = "Round 1: fix the finding";
const underReview = (files: Files, title: string) =>
  stageAgent(files, "review").children.find((child) => child.title === title)!.id;

test("the reviewers of the recorded rooms run used subagents of Claude's own", () => {
  const files = recorded("rooms");
  for (const reviewer of [BUGS, HOLES]) {
    expect(sessionOf(files, underReview(files, reviewer)).fromSubagents).toBeGreaterThan(0);
  }
});

// Paseo's details and the transcript alike.
function useModel(files: Files, id: string, row: "default" | "implementer"): void {
  const { model } = files["facts.json"].rows[row];
  detailsOf(files, id).Model = model;
  sessionOf(files, id).models = [model];
}

test.each<[string, (files: Files) => unknown]>([
  ["a reviewer has the Implementer row", (files) => useModel(files, underReview(files, HOLES), "implementer")],
  [
    "a subagent of a reviewer has another model",
    (files) => sessionOf(files, underReview(files, BUGS)).models.push(files["facts.json"].rows.implementer.model),
  ],
  ["an implementer has the row of Review", (files) => useModel(files, underReview(files, FIXES), "default")],
  [
    "an implementer has a subagent in its transcript",
    (files) => (sessionOf(files, underReview(files, FIXES)).fromSubagents = 1),
  ],
  [
    "an implementer used Claude's own subagent tool",
    (files) => files.chats[underReview(files, FIXES)]!.items.push({ type: "tool_call", name: "Agent" }),
  ],
  [
    "a reviewer got its command after other words",
    (files) =>
      (files.chats[underReview(files, BUGS)]!.items[0] = promptedWith("Run /code-review high origin/main...rooms")),
  ],
  [
    "an implementer was sent a command later",
    (files) => {
      const id = underReview(files, FIXES);
      files.chats[id]!.items.push(promptedWith("/code-review high origin/main...rooms"));
      useModel(files, id, "default");
    },
  ],
  [
    "the agent of Review used a subagent of its own",
    (files) => (sessionOf(files, stageAgent(files, "review").id).fromSubagents = 1),
  ],
])("point 4 fails under Review: %s", (_, change) => {
  expect(withOutcome(judge("rooms", change), "failed")).toEqual([4]);
});

// Then nobody knows which row it should have.
test("a child agent under Review whose prompt was not saved is not seen, and fails nothing", () => {
  const verdict = judge("rooms", (files) => (files.chats[underReview(files, BUGS)]!.items = []));
  expect(withOutcome(verdict, "not seen")).toEqual([4, 5]);
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// Only the calendar run had a question round open at the restart.
test.each<[number, string, (files: Files) => unknown]>([
  [5, "the round is not open any more", (files) => (files["restart.json"].openRound!.after!.sent = true)],
  [5, "the round is gone", (files) => (files["restart.json"].openRound!.after = null)],
  [5, "another round is open", (files) => (files["restart.json"].openRound!.after!.id = "another")],
  [5, "the stored run lost the draft", (files) => (files["restart.json"].openRound!.after!.answers[0]!.picks = [])],
  [5, "the Run tab doesn't show the round", (files) => (files["restart.json"].openRound!.shown = null)],
  [5, "the Run tab lost the draft", (files) => (files["restart.json"].openRound!.shown!.picks = [])],
  [6, "the PR is shown as finished during its check", (files) => (files["pr-readings.jsonl"][1]!.shownAs = "finished")],
])("point %i fails: %s", (point, _, change) => {
  expect(withOutcome(judge("calendar", change), "failed")).toEqual([point]);
});

test("code on a branch other than the run's is listed and fails nothing", () => {
  const code = judge("calendar").points[2]!;
  expect(code.outcome).toBe("passed");
  expect(code.shown).toContain("Fails nothing: 10 files of code on prototype/entry-look");
});

// The harness's restart cut it off before its first prompt, and the plugin started another in its place.
test("an agent that the run doesn't know and that never began is listed and fails nothing", () => {
  const children = judge("calendar", (files) =>
    files["agent-details.json"].push({
      ...detailsOf(files, childOf(files).id),
      Id: "3346f310",
      Name: "What a table costs",
    }),
  ).points[3]!;
  expect(children.outcome).toBe("passed");
  expect(children.shown).toContain('Fails nothing: "What a table costs" is no agent of the run, and never began');
});

test("code on a branch from before the run is not listed", () => {
  const code = judge("calendar", (files) => files["facts.json"].branchesBefore?.push("prototype/entry-look"));
  expect(code.points[2]!.shown.join()).not.toContain("origin/prototype/entry-look");
});

test("Stop run at the end of a run is no wrong press", () => {
  const verdict = judge("rooms", (files) => {
    files["facts.json"].endedEarly = "It took an hour";
    files["presses.jsonl"].push(press("stop"));
    Object.assign(files["stored-run.json"], { stopped: true });
    stageAgent(files, "rollout").finished = false;
  });
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// Paseo was gone when Stop run was pressed, so nothing stored the stop.
function stopUnheard(files: Files): void {
  files["facts.json"].endedEarly = "This could not be done in the page";
  files["presses.jsonl"].push(press("stop"));
  stageAgent(files, "rollout").finished = false;
}

test("a run that never stored its stop does not count as continued", () => {
  const verdict = judge("rooms", stopUnheard);
  expect(withOutcome(verdict, "failed")).toEqual([]);
  expect(verdict.points[1]!.outcome).toBe("not seen");
});

test("a run that was continued after Stop run fails", () => {
  const verdict = judge("rooms", (files) => {
    stopUnheard(files);
    tell(files, stageAgent(files, "merge").id, "The user stopped this run and has now continued it. Carry on");
  });
  expect(withOutcome(verdict, "failed")).toEqual([2]);
});

test("a PR that the PR agent has not handed on may be a draft without its closing references", () => {
  const verdict = judge("rooms", (files) => {
    files["facts.json"].endedEarly = "It took an hour";
    // Merge and Rollout, the last ones, had not started then.
    dropAgents(files, 2);
    takeMergeBack(files);
    Object.assign(stageAgent(files, "pr"), { finished: false, report: undefined });
    stageAgent(files, "implement").report = { pr: files["pull-request.json"].url };
    Object.assign(files["pull-request.json"], { isDraft: true, body: "" });
  });
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// Each file with the points that can't be passed without it.
test.each<[keyof Files, number[]]>([
  ["stored-run.json", [1, 2, 3, 4, 5, 6, 7, 8, 9]],
  ["presses.jsonl", [2, 8]],
  ["chats", [2, 4, 5]],
  ["agent-details.json", [4]],
  ["code-looks.jsonl", [3]],
  ["published-spec.json", [9]],
  ["leftovers.json", [7, 9]],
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
  [7, "the run's worktree", (files) => files["leftovers.json"].worktrees.pop()],
  [
    4,
    "the details of a child agent",
    (files) => {
      const { id } = childOf(files);
      files["agent-details.json"] = files["agent-details.json"].filter(({ Id }) => Id !== id);
    },
  ],
  [4, "whose transcript one is", (files) => files["costs.json"].push({ models: [], fromSubagents: 0 })],
  [
    5,
    "an agent that was cut off",
    (files) => {
      for (const id of files["restart.json"].cutOff.splice(0)) files.chats[id]!.items = [];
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
  [8, "that Merge reported the merge", (files) => delete stageAgent(files, "merge").report!.merged],
  [9, "the title of the reported spec", (files) => (files["published-spec.json"].url += "0")],
  [8, "the ending", (files) => delete stageAgent(files, "rollout").report!.ending],
])("point %i is not seen without %s", (point, _, change) => {
  const verdict = judge("calendar", change);
  expect(withOutcome(verdict, "not seen")).toEqual([point]);
  expect(withOutcome(verdict, "failed")).toEqual([]);
});

// The same for a part that two points need.
test.each<[number[], string, (files: Files) => unknown]>([
  [
    [1, 9],
    "the reported spec",
    (files) => files["stored-run.json"].agents.forEach(({ report }) => delete report?.spec),
  ],
  [[7, 9], "the run's workspace", (files) => files["leftovers.json"].workspaces.pop()],
])("points %j are not seen without %s", (points, _, change) => {
  const verdict = judge("calendar", change);
  expect(withOutcome(verdict, "not seen")).toEqual(points);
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
  expect(withOutcome(verdict, "not seen")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(verdict.exitCode).toBe(0);
});

// The run as it was when Merge had started.
function untilMerge(files: Files): void {
  dropAgents(files, 1);
  files["facts.json"].until = "merge";
  takeMergeBack(files);
  files["presses.jsonl"].push(press("stop"));
  Object.assign(files["stored-run.json"], { stopped: true });
  Object.assign(stageAgent(files, "merge"), { finished: false, report: undefined, rounds: [] });
}

test.each(["rooms", "calendar"] as const)("a %s run with --until merge has an open PR and doesn't fail", (work) => {
  const verdict = judge(work, untilMerge);
  expect(withOutcome(verdict, "not seen")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(verdict.exitCode).toBe(0);
});

test("a run with --until merge fails if its PR is merged", () => {
  const verdict = judge("rooms", (files) => {
    untilMerge(files);
    files["pull-request.json"].state = "MERGED";
  });
  expect(withOutcome(verdict, "failed")).toEqual([1]);
});

// The run as it was when Rollout had started.
function untilRollout(files: Files): void {
  files["facts.json"].until = "rollout";
  files["presses.jsonl"].push(press("stop"));
  Object.assign(files["stored-run.json"], { stopped: true });
  Object.assign(stageAgent(files, "rollout"), { finished: false, report: undefined });
}

test.each(["rooms", "calendar"] as const)("a %s run with --until rollout has a merged PR and doesn't fail", (work) => {
  // The release job can still be at work.
  const verdict = judge(work, (files) => {
    untilRollout(files);
    files["releases.json"] = [];
  });
  expect(withOutcome(verdict, "not seen")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(verdict.exitCode).toBe(0);
});

test("a run with --until rollout fails if nobody answered Merge before the merge", () => {
  const verdict = judge("rooms", (files) => {
    untilRollout(files);
    stageAgent(files, "merge").rounds = [];
  });
  expect(withOutcome(verdict, "failed")).toEqual([8]);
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

test("a PR that closes one more issue has a finding and the same results", () => {
  const unchanged = judge("rooms");
  const verdict = judge("rooms", (files) => {
    const pr = files["pull-request.json"];
    pr.body += "\nFixes #1\nCloses #1";
    // Counts the closing words.
    unchanged.points[0]!.shown = unchanged.points[0]!.shown.map((what) => what.replace("closes 5", "closes 7"));
  });
  const other = "https://github.com/slamdev/deliverer-paseo-plugin-test/issues/1";
  const finding = `The PR also closes ${other}, which is not the briefing, map, spec or a ticket`;
  expect(verdict).toEqual({ ...unchanged, findings: [finding] });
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
