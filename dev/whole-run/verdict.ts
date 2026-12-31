import { isAnswered } from "../../shared/questions.ts";
import { isFinished, STAGE_IDS, type StageId, STAGE_NAMES } from "../../shared/stages.ts";
import { targetOf } from "../test-repo.ts";
import type { CodeLook, PullRequest, SavedEvidence } from "./saved-evidence.ts";
import { agentsOf, findRefineEnding, findPr, findSpecReport, nameOfChild, type StoredRun } from "./stored-run.ts";
import { type Work, WORKS } from "./works.ts";

export type Outcome = "passed" | "failed" | "not seen";

export interface Point {
  number: number;
  claim: string;
  outcome: Outcome;
  // What the evidence shows of it: first what is wrong, then what is missing, then what is right.
  shown: string[];
}

export interface Verdict {
  points: Point[];
  // What else the human should know. It fails nothing.
  findings: string[];
  exitCode: 0 | 1;
  // Names the points that were not seen.
  lastLine: string;
}

interface Findings {
  wrong: string[];
  // What a "passed" would need besides.
  missing: string[];
  right: string[];
}

type Judge = (evidence: SavedEvidence, found: Findings) => void;

const counted = (count: number, what: string, several = `${what}s`) => `${count} ${count === 1 ? what : several}`;

// Any other press changes what the run does.
const ANSWERING = ["submit", "open chat", "answer", "allow"];

// The words that begin the message to go on after a restart: Paseo's own, and the plugin's.
const GO_ON = ["Resume working.", "A restart of Paseo cut off your last turn."];

// The words of Continue, the second one after why the last turn failed.
const CONTINUED = [
  /^The user stopped this run and has now continued it\./,
  /^Your last turn failed.*The user has now continued this run\./s,
];

// Repeats the plugin's own stages, whose imports Node can't load without a bundler.
const WITH_IMPLEMENTERS: StageId[] = ["implement", "settle", "review", "merge"];

// How the prompt of a reviewer begins, which is one of Claude's two commands.
const REVIEW_COMMAND = /^\/(code|security)-review(\s|$)/;

// What Claude Code calls its own ways to start a subagent.
const OWN_SUBAGENT_TOOLS = ["Task", "Agent", "Workflow"];

const branchOf = ({ facts, storedRun }: SavedEvidence) => storedRun?.branch ?? facts.name;

const wasSeenToItsEnd = ({ facts, storedRun }: SavedEvidence) =>
  facts.until === undefined && facts.endedEarly === undefined && storedRun !== undefined && isFinished(storedRun);

const messagesTo = ({ chats }: SavedEvidence, agentId: string) =>
  chats.get(agentId)?.flatMap(({ type, text }) => (type === "user_message" && text !== undefined ? [text] : []));

// `undefined` if the prompt of this child agent under Review was not saved.
function isReviewer({ chats }: SavedEvidence, agentId: string): boolean | undefined {
  const first = chats.get(agentId)?.find(({ type, agentMessage }) => type === "user_message" || agentMessage);
  const prompt = first?.agentMessage?.text ?? first?.text;
  return prompt === undefined ? undefined : REVIEW_COMMAND.test(prompt);
}

function judgeMain({ facts: { mainBefore, mainAfter } }: SavedEvidence, { wrong, missing, right }: Findings): void {
  if (mainBefore === undefined || mainAfter === undefined) missing.push("The commit of main, before and after");
  else if (mainBefore !== mainAfter) wrong.push(`main moved from ${mainBefore} to ${mainAfter}`);
  else right.push(`main is still at ${mainBefore}`);
}

// What GitHub skips when it looks for closing words.
const NOT_READ = /<!--.*?-->|```.*?```|`[^`\n]*`/gs;

// GitHub's closing words, each with one issue: `#7`, `owner/repo#7` or its address.
const CLOSING =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)(\d+)/gi;

/** The web addresses of the issues that the closing words in the text of this PR name. */
function closedBy({ url, body }: PullRequest): string[] {
  const [ownRepo] = url.replace("https://github.com/", "").split("/pull/");
  return [...body.replaceAll(NOT_READ, "").matchAll(CLOSING)].map(
    ([, inAddress, named, number]) => `https://github.com/${inAddress ?? named ?? ownRepo}/issues/${number}`,
  );
}

function issuesToClose(run: StoredRun): { of: string; url: string | undefined }[] {
  const reports = run.agents.flatMap(({ report }) => report ?? []);
  const tickets = reports.findLast((report) => report.tickets?.length)?.tickets ?? [{ reference: undefined }];
  return [
    { of: "the briefing or map", url: findRefineEnding(run)?.url },
    { of: "the spec", url: reports.findLast(({ spec }) => spec)?.spec },
    ...tickets.map(({ reference }) => ({ of: "a ticket", url: reference })),
  ];
}

const judgePr: Judge = (evidence, found) => {
  judgeMain(evidence, found);
  const { wrong, missing, right } = found;
  const { storedRun, pullRequest } = evidence;
  const reported = storedRun && findPr(storedRun);
  if (!storedRun || reported === undefined) {
    if (wasSeenToItsEnd(evidence)) wrong.push("The run ended without a PR");
    else missing.push("A reported PR");
    return;
  }
  if (pullRequest?.url !== reported) {
    missing.push(`What GitHub says of ${reported}`);
    return;
  }

  const branch = branchOf(evidence);
  if (pullRequest.headRefName !== branch)
    wrong.push(`The PR is of the branch ${pullRequest.headRefName}, not ${branch}`);
  const target = targetOf(evidence.facts.name);
  if (pullRequest.baseRefName !== target) wrong.push(`The PR is into ${pullRequest.baseRefName}, not ${target}`);
  const wanted = storedRun.agents.some(({ stage, report }) => stage === "merge" && report) ? "MERGED" : "OPEN";
  if (pullRequest.state !== wanted)
    wrong.push(`The PR is ${pullRequest.state.toLowerCase()}, not ${wanted.toLowerCase()}`);
  // Until the PR agent hands it on, the PR may be a draft that lacks something.
  if (!storedRun.agents.some(({ stage, report }) => stage === "pr" && report)) {
    missing.push("The report of the PR agent");
    return;
  }

  if (pullRequest.isDraft) wrong.push("The PR is a draft");
  const checks = pullRequest.statusCheckRollup;
  if (checks.length === 0) missing.push("A check of the PR");
  const red = checks.filter(({ conclusion }) => !["SUCCESS", "NEUTRAL", "SKIPPED"].includes(conclusion));
  for (const { name, status, conclusion } of red) {
    wrong.push(`The check "${name}" of the PR is not green: ${(conclusion || status).toLowerCase()}`);
  }

  const closes = closedBy(pullRequest).map((url) => url.toLowerCase());
  const expected = issuesToClose(storedRun);
  for (const { of, url } of expected) {
    if (url === undefined) missing.push(`The report of ${of}`);
    else if (!closes.includes(url.toLowerCase())) wrong.push(`The PR does not close ${of}: ${url}`);
  }
  right.push(
    `${reported} is of the branch ${pullRequest.headRefName} into ${pullRequest.baseRefName}, and closes ${counted(closes.length, "issue")}`,
  );
};

const judgePresses: Judge = (evidence, { wrong, missing, right }) => {
  const { storedRun, presses } = evidence;
  if (presses) {
    const others = presses.filter(
      // As the last press, Stop run only ends a run that the harness is done with.
      ({ kind }, index) => !ANSWERING.includes(kind) && !(kind === "stop" && index === presses.length - 1),
    );
    for (const { did } of others) wrong.push(did);
    if (!presses.some(({ kind }) => kind === "submit")) missing.push("The submit among the presses");
    right.push(counted(presses.length, "press", "presses"));
  } else {
    missing.push("The list of presses");
  }

  if (!storedRun) {
    missing.push("The stored run");
    return;
  }
  const names = new Map(agentsOf(storedRun).map(({ id, name }) => [id, name]));
  for (const { id, replaces, dismissed, setByHand } of storedRun.agents) {
    if (replaces !== undefined || dismissed === "replaced") wrong.push(`Retry was used on ${names.get(id)}`);
    if (setByHand || dismissed === "set by hand") wrong.push(`The result of ${names.get(id)} was set by hand`);
  }
  const stopped = presses?.at(-1)?.kind === "stop";
  // Continue takes the stop out of the stored run, but a Paseo that was gone at the press never stored it.
  if (stopped && !storedRun.stopped && !isFinished(storedRun)) missing.push("The stop in the stored run");
  if (presses && !stopped && storedRun.stopped) wrong.push("The run was stopped, and not by the harness");
  for (const { id, name } of agentsOf(storedRun)) {
    const messages = messagesTo(evidence, id);
    if (!messages) missing.push(`The chat of ${name}`);
    else if (messages.some((text) => CONTINUED.some((words) => words.test(text)))) wrong.push(`${name} was continued`);
  }
};

const isMarkdown = (file: string) => file.toLowerCase().endsWith(".md");

// The changed files of the run's branch and its worktree, and those of all other branches.
function sortFiles({ worktree, branches }: CodeLook, runBranch: string, branchesBefore: string[]) {
  const isOfRun = ({ name }: { name: string }) => name === runBranch || name === `origin/${runBranch}`;
  return {
    ofRun: [...worktree.files, ...branches.filter(isOfRun).flatMap(({ files }) => files)],
    // Those from before the run are of other runs.
    elsewhere: branches.filter(
      (branch) => !isOfRun(branch) && !branchesBefore.some((name) => branch.name === `origin/${name}`),
    ),
  };
}

const judgeCode: Judge = (evidence, { wrong, missing, right }) => {
  const { facts, storedRun, codeLooks = [] } = evidence;
  const looks = codeLooks.filter(({ ended }) => !ended.includes("implement"));
  const files = new Set<string>();
  const elsewhere = new Map<string, number>();
  for (const look of looks) {
    const sorted = sortFiles(look, branchOf(evidence), facts.branchesBefore ?? []);
    for (const file of sorted.ofRun) files.add(file);
    for (const branch of sorted.elsewhere) {
      const code = branch.files.filter((file) => !isMarkdown(file));
      if (code.length > 0) elsewhere.set(branch.name, code.length);
    }
  }
  const code = [...files].filter((file) => !isMarkdown(file));
  if (code.length > 0) wrong.push(`Changed before Implement: ${code.join(", ")}`);

  const stages = new Set(storedRun?.agents.map(({ stage }) => stage));
  if (!stages.has("implement")) missing.push("The start of Implement");
  for (const stage of stages) {
    // From Implement on, code may change.
    if (STAGE_IDS.indexOf(stage) >= STAGE_IDS.indexOf("implement")) continue;
    if (!looks.some(({ ended }) => ended.at(-1) === stage))
      missing.push(`A look at the files after ${STAGE_NAMES[stage]}`);
  }
  if (stages.has("implement") && !looks.some(({ implementStarted }) => implementStarted)) {
    missing.push("A look at the files when Implement started");
  }
  right.push(
    `${counted(looks.length, "look")} before the end of Implement, with these changes: ${[...files].join(", ") || "none"}`,
  );
  for (const [name, count] of elsewhere) right.push(`Fails nothing: ${counted(count, "file")} of code on ${name}`);
};

const judgeChildren: Judge = (evidence, { wrong, missing, right }) => {
  const { facts, storedRun, agentDetails = [], sessions = [] } = evidence;
  if (!storedRun) {
    missing.push("The stored run");
    return;
  }
  const details = new Map(agentDetails.map((agent) => [agent.Id, agent]));
  const agents = agentsOf(storedRun);
  const known = new Set(agents.map(({ id }) => id));
  for (const { Id, Name } of agentDetails) {
    if (known.has(Id)) continue;
    // A restart can cut off an agent before it gets its first prompt. The plugin then starts another in its place.
    if (sessions.some(({ agentId }) => agentId === Id)) wrong.push(`"${Name}" is no agent of the run`);
    else right.push(`Fails nothing: "${Name}" is no agent of the run, and never began`);
  }

  const children = storedRun.agents.flatMap(({ stage, children: ofStage }) =>
    ofStage.map((child) => {
      const reviews = stage === "review" ? isReviewer(evidence, child.id) : false;
      const row = WITH_IMPLEMENTERS.includes(stage) && !reviews ? facts.rows.implementer : facts.rows.default;
      return { ...child, name: nameOfChild(child), reviews, row };
    }),
  );
  if (children.length === 0) missing.push("A child agent");
  for (const { id, name, parentId, reviews, row } of children) {
    // Then nobody knows which row it should have.
    if (reviews === undefined) {
      missing.push(`The prompt of "${name}"`);
      continue;
    }
    const seen = details.get(id);
    if (seen) {
      const wanted = `${row.provider}/${row.model} in ${row.mode}`;
      const actual = `${seen.Provider}/${seen.Model} in ${seen.Mode}`;
      if (actual !== wanted) wrong.push(`"${name}" was started as ${actual}, not as ${wanted}`);
      // Paseo forgets the parent once that one is archived.
      if (seen.ParentAgentId === null) missing.push(`The parent of "${name}"`);
      else if (seen.ParentAgentId !== parentId) wrong.push(`"${name}" has another parent in Paseo`);
    } else {
      missing.push(`Paseo's details of "${name}"`);
    }
  }

  const childOf = new Map(children.map((child) => [child.id, child]));
  for (const { id, name } of agents) {
    const child = childOf.get(id);
    if (child && child.reviews === undefined) continue;
    const chat = evidence.chats.get(id);
    if (!chat) missing.push(`The chat of ${name}`);
    const own = sessions.filter(({ agentId }) => agentId === id);
    const models = new Set(own.flatMap((session) => session.models));
    if (models.size === 0) missing.push(`The transcript of ${name}`);
    const usedTool = chat?.some((item) => OWN_SUBAGENT_TOOLS.includes(item.name ?? ""));
    // Both commands of a reviewer need them.
    if (!child?.reviews && (usedTool || own.some(({ fromSubagents }) => fromSubagents > 0))) {
      wrong.push(`${name} used a subagent of Claude's own`);
    }
    const { model } = child?.row ?? facts.rows.default;
    const others = [...models].filter((used) => used !== model);
    if (others.length > 0) wrong.push(`${name} worked with ${others.join(", ")}`);
  }
  if (sessions.some(({ agentId }) => agentId === undefined)) missing.push("The agent of each transcript");
  right.push(`${counted(children.length, "child agent")} in the stored run`);
};

const judgeRestart: Judge = (evidence, { wrong, missing, right }) => {
  const { storedRun, restart } = evidence;
  if (!storedRun || !restart) {
    missing.push(storedRun ? "A restart of Paseo" : "The stored run");
    return;
  }
  if (restart.cutOff.length === 0) missing.push("An agent that the restart cut off");
  for (const { id, name } of agentsOf(storedRun)) {
    const messages = messagesTo(evidence, id);
    if (!messages) {
      missing.push(`The chat of ${name}`);
      continue;
    }
    const times = messages.filter((text) => GO_ON.some((words) => text.startsWith(words))).length;
    const wasCutOff = restart.cutOff.includes(id);
    if (times !== (wasCutOff ? 1 : 0)) {
      wrong.push(`${name} was ${wasCutOff ? "" : "not "}cut off, and was told ${counted(times, "time")} to go on`);
    } else if (wasCutOff) {
      right.push(`${name} was cut off, and was told once to go on`);
    }
  }

  const { openRound } = restart;
  if (!openRound) {
    missing.push("An open question round at the restart");
    return;
  }
  const { before, after, shown } = openRound;
  const [draft] = before.answers;
  if (!draft || !isAnswered(draft)) missing.push("A draft answer in the open round");
  const text = JSON.stringify;
  if (after?.id !== before.id || after.sent)
    wrong.push("The open round was gone from the stored run after the restart");
  else if (text(after.answers) !== text(before.answers)) wrong.push("The stored run lost the draft of the open round");
  else right.push("The stored run had the open round again, with its answers so far");
  if (!shown) wrong.push("The Run tab did not show the open round after the restart");
  else if (text(shown) !== text(draft)) wrong.push("The Run tab showed the open round without its draft");
  else right.push("The Run tab showed the open round again, with its draft");
};

const judgeWaiting: Judge = ({ prReadings = [] }, { wrong, missing, right }) => {
  // After PR's end a check can be unfinished again, because Merge pushes too.
  const duringPr = prReadings.filter(({ ended }) => !ended?.includes("pr"));
  const waiting = duringPr.filter(({ checks }) => checks.some(({ status }) => status !== "COMPLETED"));
  if (waiting.length === 0) missing.push("A look at the Run tab while a check of the PR was unfinished");
  for (const { at, shownAs } of waiting) {
    if (shownAs !== "running") wrong.push(`PR was shown as ${shownAs} at ${at}, while its check was unfinished`);
  }
  right.push(
    `${counted(waiting.length, "look")} with an unfinished check, out of ${duringPr.length} before the end of PR`,
  );
};

const judgeLeftovers: Judge = (evidence, { wrong, missing, right }) => {
  const { facts, storedRun, leftovers } = evidence;
  // Before that, the workspaces of its child agents may be in use.
  if (!storedRun || !isFinished(storedRun)) missing.push("The end of the run");
  if (!leftovers) missing.push("What is left of workspaces, worktrees and uncommitted files");
  if (!storedRun || !leftovers || !isFinished(storedRun)) return;

  const { workspaces, worktrees } = leftovers;
  if (!workspaces.some(({ workspaceId }) => workspaceId === facts.workspaceId)) missing.push("The run's workspace");
  for (const { workspaceId, name } of workspaces) {
    if (workspaceId !== facts.workspaceId) wrong.push(`The workspace "${name}" is left`);
  }
  const [clone, ...others] = worktrees;
  if (!clone || !others.some(({ folder }) => folder === storedRun.root)) missing.push("The run's worktree");
  for (const { folder } of others) if (folder !== storedRun.root) wrong.push(`The worktree ${folder} is left`);
  for (const { folder, uncommitted } of worktrees) {
    if (uncommitted === null) wrong.push(`Git still lists the worktree ${folder}, whose folder is gone`);
    else if (uncommitted.length > 0) wrong.push(`Not committed in ${folder}: ${uncommitted.join(", ")}`);
  }
  right.push(`${counted(workspaces.length, "workspace")}, and ${counted(others.length, "worktree")} beside the clone`);
};

const judgeMergeAndRollout: Judge = (evidence, { wrong, missing, right }) => {
  const { storedRun, presses, roundTimes = [], pullRequest, releases } = evidence;
  const merge = storedRun?.agents.findLast(({ stage }) => stage === "merge");
  const rollout = storedRun?.agents.findLast(({ stage }) => stage === "rollout");
  const merged = merge?.report?.merged;
  const mergeEnding = merge?.report?.ending;
  if (merged) right.push('Merge reported "merged"');
  else if (mergeEnding === undefined) missing.push("That Merge reported the merge");
  else wrong.push(`Merge reported "${mergeEnding}", not "merged"`);
  const ending = rollout?.report?.ending;
  if (ending === undefined) missing.push("The ending that Rollout reports");
  else if (ending !== "shipped") wrong.push(`Rollout reported "${ending}", not "shipped"`);
  else right.push(`Rollout reported "${ending}"`);

  if (!pullRequest) {
    missing.push("What GitHub says of the PR");
    return;
  }
  const { mergedAt, mergeCommit } = pullRequest;
  if (mergedAt === null || mergeCommit === null) {
    if (merge?.report === undefined) missing.push("The merge");
    else wrong.push("The PR is not merged");
    return;
  }

  const rounds = merge?.rounds.map(({ id }) => id) ?? [];
  const sent = presses?.find(({ round }) => round !== undefined && rounds.includes(round));
  if (!storedRun || !presses) missing.push("When the answers to Merge were sent");
  else if (!sent) wrong.push(`The PR was merged at ${mergedAt}, without an answer to Merge`);
  else if (Date.parse(mergedAt) < Date.parse(sent.at)) {
    wrong.push(`The PR was merged at ${mergedAt}, before the answers to Merge were sent at ${sent.at}`);
  } else {
    right.push(`The answers to Merge were sent at ${sent.at}, and the PR was merged at ${mergedAt}`);
    const wasAnswered = (id: string) =>
      presses.some(({ round, at }) => round === id && Date.parse(at) <= Date.parse(mergedAt));
    // Only the last one can have been open at the merge: a new round takes the place of an open one.
    const last = roundTimes.findLast(
      ({ agent, at, milliseconds }) =>
        agent === STAGE_NAMES.merge && Date.parse(at) - milliseconds <= Date.parse(mergedAt),
    );
    if (last && !wasAnswered(last.id)) {
      wrong.push(`The PR was merged at ${mergedAt}, while a later round of Merge had no answer`);
    }
    if (rounds.some((id) => !wasAnswered(id) && !roundTimes.some((one) => one.id === id))) {
      missing.push("When Merge asked a round that had no answer before the merge");
    }
  }

  const release = releases?.find(({ commit }) => commit === mergeCommit.oid);
  if (release) right.push(`${release.tag} is a release of the merge commit`);
  // Until Rollout has reported, the job may still be at work.
  else if (!releases || ending === undefined) missing.push("A release of the merge commit");
  else wrong.push(`There is no release of the merge commit ${mergeCommit.oid}`);
};

const judgeName: Judge = ({ facts, storedRun, publishedSpec, leftovers }, { wrong, missing, right }) => {
  const report = storedRun && findSpecReport(storedRun);
  if (!report) {
    missing.push("The report of Spec");
    return;
  }
  const { spec, title } = report;
  if (title === undefined) wrong.push("Spec reported no title");
  if (!publishedSpec || publishedSpec.url !== spec) missing.push("The title of the reported spec on GitHub");
  else {
    const wanted = publishedSpec.title.replace(/^Spec:/i, "").trim();
    if (title !== undefined && title !== wanted) {
      wrong.push(`Spec reported the title "${title}", but the spec is called "${publishedSpec.title}"`);
    } else right.push(`The spec is called "${publishedSpec.title}"`);
  }
  const workspace = leftovers?.workspaces.find(({ workspaceId }) => workspaceId === facts.workspaceId);
  if (!workspace) missing.push("The name of the run's workspace");
  else if (title !== undefined && workspace.name !== title) {
    wrong.push(`The workspace is called "${workspace.name}", not "${title}"`);
  } else right.push(`The workspace is called "${workspace.name}"`);
};

const POINTS: { claim: string; judge: Judge }[] = [
  { claim: "PR into the run's target that closes the right issues, main untouched", judge: judgePr },
  { claim: "Only questions were answered", judge: judgePresses },
  { claim: "No code before Implement", judge: judgeCode },
  { claim: "Every child agent was a Paseo agent with its row's settings", judge: judgeChildren },
  { claim: "Each cut-off agent continued once, an open round there again", judge: judgeRestart },
  { claim: "PR shown as running while it waited for CI", judge: judgeWaiting },
  { claim: "No child workspace and no uncommitted file left", judge: judgeLeftovers },
  { claim: "Merged on the human's word, and rolled out", judge: judgeMergeAndRollout },
  { claim: "Workspace named after the spec, without prefix or number", judge: judgeName },
];

function findWrongEnding({ facts: { work }, storedRun }: SavedEvidence): string[] {
  const ending = storedRun && findRefineEnding(storedRun);
  const wanted = WORKS[work];
  if (!ending || ending.kind === wanted) return [];
  return [`${STAGE_NAMES.refine} ended in a ${ending.kind}, but ${work} is made to end it in a ${wanted}`];
}

// The PR stage is told to keep the references that were in the text already, so one of these can be right.
function findOtherClosed({ storedRun, pullRequest }: SavedEvidence): string[] {
  if (!storedRun || !pullRequest || pullRequest.url !== findPr(storedRun)) return [];
  const expected = issuesToClose(storedRun).map(({ url }) => url?.toLowerCase());
  // Then one of the closed issues can be the one that was not reported.
  if (expected.includes(undefined)) return [];
  const others = closedBy(pullRequest).filter((url) => !expected.includes(url.toLowerCase()));
  return [...new Set(others)].map(
    (url) => `The PR also closes ${url}, which is not the briefing, map, spec or a ticket`,
  );
}

/** Says of each of the nine points what the evidence shows. Asks neither Paseo nor GitHub. */
export function giveVerdict(evidence: SavedEvidence): Verdict {
  const { facts } = evidence;
  const wholeRun = wasSeenToItsEnd(evidence);
  const points = POINTS.map(({ claim, judge }, index): Point => {
    const found: Findings = { wrong: [], missing: [], right: [] };
    judge(evidence, found);
    const { wrong, missing, right } = found;
    // What has gone well so far can still go wrong in the part that didn't happen.
    if (!wholeRun && missing.length === 0) missing.push("The rest of the run");
    const outcome = wrong.length > 0 ? "failed" : missing.length > 0 ? "not seen" : "passed";
    const shown = [...new Set(wrong), ...missing.map((what) => `Not seen: ${what}`), ...right];
    return { number: index + 1, claim, outcome, shown };
  });

  const reachedItsEnd = facts.endedEarly === undefined && (facts.until !== undefined || wholeRun);
  const unseen = points.filter(({ outcome }) => outcome === "not seen");
  return {
    points,
    findings: [...findWrongEnding(evidence), ...findOtherClosed(evidence)],
    exitCode: reachedItsEnd && points.every(({ outcome }) => outcome !== "failed") ? 0 : 1,
    lastLine:
      unseen.length === 0
        ? `Every point was seen on ${facts.work}`
        : `Not seen on ${facts.work}: ${unseen.map(({ number, claim }) => `${number} (${claim})`).join(", ")}`,
  };
}

export interface RunEnd {
  work: Work;
  // Of the run's own process, and `null` if that was killed.
  exitCode: number | null;
  // Missing if the run gave no verdict.
  lastLine?: string;
}

/** The end of several runs together. One that fails is enough to fail them. */
export const joinEnds = (ends: RunEnd[]): Pick<Verdict, "exitCode" | "lastLine"> => ({
  exitCode: ends.every(({ exitCode }) => exitCode === 0) ? 0 : 1,
  lastLine: ends.map(({ work, lastLine = `No verdict on ${work}` }) => lastLine).join(". "),
});
