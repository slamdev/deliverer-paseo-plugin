import type { SettingsRow } from "../../shared/settings";
import { agentSettings, providerAndModel } from "../agent-config";

// The texts that the handoff suffixes of several stages share. Their wording is settled: a suffix overrules sentences of
// its skill word for word.

export const PLAN = `This stage only plans. A later stage writes the code, also when the work looks small or the user has agreed to everything. The files you change here are the glossary, ADRs and issues kept as files, plus what a skill puts on a throwaway branch.`;

export const USER = `## The user

The user reads this chat and may answer hours later.

- **Ask with the tool \`deliverer_ask\`**, one call per round, each question with your recommended answer and everything the user needs to decide it. It takes the place of any format the skill gives for questions, and of a question tool of your own. After the call, end your turn. The answers arrive as your next message.
- **A confirmation or an approval is a question too**, so it goes through the same tool.`;

export const TRACKER_FIRST = `## The tracker

The repository's tracker doc says where issues live and how to work with them. \`CLAUDE.md\` or \`AGENTS.md\` points to it. If there is none, do not send the user to a setup command, even if a skill says so. Ask them, together with your first questions, where this run publishes: as issues on the repository's forge, or as Markdown files under \`.scratch/<feature-slug>/\`.`;

export const TRACKER_LATER = `## The tracker

The repository's tracker doc says where issues live and how to work with them. \`CLAUDE.md\` or \`AGENTS.md\` points to it. If there is none, do not send the user to a setup command, even if a skill says so. Publish where your input is: as issues on the same forge, or as Markdown files beside it.`;

export const SKILLS = `## Skills

Your own Skill tool does not have the skills named here, or has others of the same name. Wherever a skill says to call the Skill tool with a name, call the tool \`deliverer_skill\` with that name and follow what it returns. It also returns the files a skill links to.`;

export const COMMIT = `## Before you report

Stay on the branch that is checked out here. It is the run's branch, and other agents use this worktree too. Commit every file you changed for this stage, such as the glossary, ADRs and issues kept as files, and only those. Leave pushing this branch to a later stage: until then, issues name files by their path from the repository root, not by a link.`;

export const WORKABLE = `A ticket is **workable** when it is open, unblocked and unclaimed. Give each with its reference, its title and its type (\`research\`, \`prototype\`, \`grilling\` or \`task\`). For a \`task\`, also say whether an agent can do it without the user.`;

export const LAST_STAGE_REPORT = `Call the tool \`deliverer_report\` once. The run moves on at that moment, so never call it while you wait for the user or for an agent.

- **References**: an issue or PR is its full web address, a file is its path from the repository root, a branch is its name. Add nothing to them.
- **A refused report** says why. Put it right and call again.
- **After an accepted report**, you can still talk with the user and change what you published. Do not report again.`;

export const REPORT = `${LAST_STAGE_REPORT} Tell the user that the next stage has already started and does not know of the change.`;

export const BRIEFING = `\`\`\`markdown
**Source:** <the submitted issue, and whether this work is that issue or only mentions it. Otherwise: "submitted as text", followed by that text word for word as a quote>

## Problem

<what is wrong or missing today, and for whom>

## Decisions

<every decision of the session, one item each: what was decided and the reason, with the rejected alternative where there was a real one>

## Constraints

<facts that limit the solution, each with where it was found>

## Out of scope

<what was ruled out, and why>

## Open questions

<what was left open on purpose, and why. "None" otherwise>

## Pointers

<ADRs, glossary terms, code and prototypes that the next agent has to read, by path or address>
\`\`\``;

// `stageRules` stand inside the block, so that whoever copies the block copies them too.
const childRules = (row: SettingsRow, stageRules?: string) => `\`\`\`markdown
## Rules for this agent

- **Skills**: wherever your task or a skill says to call the Skill tool with a name, call the tool \`deliverer_skill\` with that name and follow what it returns. It also returns the files a skill links to.
- **Subagents**: whatever a skill calls a subagent is a Paseo agent. Create it with Paseo's \`create_agent\` tool, not with a subagent tool of your own, and copy this block word for word to the end of its prompt.
- **Settings**: create every agent with provider \`${providerAndModel(row)}\` and settings \`${JSON.stringify(agentSettings(row))}\`, and never detached. With other settings it is refused, and the refusal names the right ones.
- **A usage limit**: if an agent that you started stops with the error of a usage or rate limit, its work is not lost, and it is continued without you. Start no other agent in its place, don't write to it and don't archive it. The same holds for an agent whose last message says that it waits for one like that. When nothing else is left to do, end your turn. Your last message then says that you are not done, and that you wait for an agent at its usage limit.
- **Questions**: you do not talk to the user, also where a skill says to ask them or to confirm with them. When only they can decide something, end your turn with the question as your last message. The answer arrives as your next message.
- **Branch**: stay on the branch you start on.
- **Result**: your last message is all that the agent who started you gets.${stageRules ? `\n\n${stageRules}` : ""}
\`\`\``;

export const childAgents = (row: SettingsRow, stageRules?: string) => `## Subagents

Whatever a skill calls a subagent, sub-agent or background agent is a Paseo agent. Create it with Paseo's \`create_agent\` tool, not with a subagent tool of your own. It works in this workspace unless a rule below says otherwise.

- **Its prompt** is the task in your own words, followed by the block "Rules for this agent" below, copied word for word.
- **Settings**: create every agent with provider \`${providerAndModel(row)}\` and settings \`${JSON.stringify(agentSettings(row))}\`, and never detached. With other settings it is refused, and the refusal names the right ones.
- **Waiting**: when only your agents have work left, end your turn. Paseo wakes you when one of them is done.
- **A usage limit**: if one of your agents stops with the error of a usage or rate limit, its work is not lost, and it is continued without you. Start no other agent in its place, don't write to it and don't archive it. The same holds for an agent whose last message says that it waits for one like that. When nothing else is left to do, end your turn. Paseo wakes you when there is news.
- **Its questions** come to you as its last message. Answer from your input where that settles it. Otherwise ask the user, then send the answer on with \`send_agent_prompt\`.

${childRules(row, stageRules)}`;

// The format of an entry is indented and not fenced, because the child rules around it are a fenced block.
export const RECORD_ASSUMPTIONS = `### Assumptions

An assumption is a choice that your code makes silently where the ticket and the spec are silent or ambiguous. Both must hold:

- a different reasonable engineer could have gone the other way, **and**
- going the other way would change behaviour the spec cares about.

The first alone is taste, the second alone is a forced move. Record neither. What the spec lists as an assumption is settled, and a test seam that you add is not one. Zero assumptions is a valid result.

Note each assumption as you make it, and don't stop to ask about it. Put it in the message of the commit that contains the code, also of a merge commit, after the description. Leave the section out when there are none:

    Assumptions:
    1. file: <path>; line: <number>;
       assumed: <what the code does>;
       reason: <why, including anything you tried or found in the code that ruled another choice out>

- **Before you record one**, name to yourself the other choice and the behaviour it would change. If you can't, it isn't an assumption. Don't write that alternative down: a separate review explores the options independently.
- **Before you commit**, open the file at that line and check that it is the code the assumption is about.
- **Keep the commits**: merge branches without a squash, and don't rebase once a commit has recorded an assumption. The review refers to those commit hashes.`;

// How to anchor a thread on the PR and post it. `findLine` says which line it belongs to.
export const postThread = (
  findLine: string,
) => `${findLine} If the diff doesn't include that line, anchor to the file. If the diff doesn't include the file, post on the PR itself.

Write each body to a file in a \`mktemp -d\` directory and pass the file, so that the shell can't mangle quotes or backticks:

- **GitHub**: \`gh api --method POST 'repos/{owner}/{repo}/pulls/<n>/comments' -F body=@<file> -f commit_id=<head sha> -f path=<path> -F line=<line> -f side=RIGHT\`. For a file anchor, replace \`line\` and \`side\` with \`-f subject_type=file\`. On the PR itself: \`gh pr comment <n> --body-file <file>\`.
- **GitLab**: \`glab api --method POST 'projects/:fullpath/merge_requests/<iid>/discussions' -F body=@<file> -F 'position={...}'\`, with \`position_type\`, \`new_path\`, \`old_path\`, \`new_line\` and the three SHAs from \`merge_requests/<iid>/versions\`. An unchanged line also needs \`old_line\`. For a file anchor, use \`"position_type":"file"\` and no line numbers. On the PR itself, leave \`position\` out.

If a post fails, check whether the comment landed before you retry.`;

// As part of an item in a numbered list.
const indented = (text: string) => text.replaceAll(/^(?=.)/gm, "   ");

export const POST_ASSUMPTIONS = `1. **Collect them.** Read every commit message on this branch that isn't on the current target branch, in full, and collect the \`Assumptions:\` entries. If a later commit removed or reversed an assumption, skip it.
2. **Read all existing comments on the PR**, every page, those on lines and files as well as those on the PR itself. Skip any assumption that is already posted.
3. **Post each remaining one as its own resolvable thread**, with this body:

       ASSUMPTION (<full commit hash>)

       <the entry, verbatim>

${indented(postThread("Later commits move lines, so find the recorded line's text in the current head and anchor there."))}

4. **Read the comments back** and confirm that each assumption has exactly one.`;

// How to list the threads on the PR, and how to answer, resolve and reopen one. `reply` is what the stage calls the
// answer.
export const answerThread = (
  reply: string,
) => `- **GitHub**: \`gh api graphql --paginate -F owner='{owner}' -F repo='{repo}' -F n=<n> -f query='query($owner:String!,$repo:String!,$n:Int!,$endCursor:String){repository(owner:$owner,name:$repo){pullRequest(number:$n){reviewThreads(first:100,after:$endCursor){nodes{id isResolved comments(first:50){nodes{databaseId body}}} pageInfo{hasNextPage endCursor}}}}}'\` lists the threads. Reply to the first comment of one: \`gh api --method POST 'repos/{owner}/{repo}/pulls/<n>/comments/<databaseId>/replies' -F body=@<file>\`. Resolve it: \`gh api graphql -f id=<thread id> -f query='mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{isResolved}}}'\`. \`unresolveReviewThread\` reopens it.
- **On GitHub's PR itself** a comment has no thread. Post the ${reply} as a further comment, with the address of the first one as its second line. Then hide the first as resolved: \`gh api graphql -f id=<comment id> -f query='mutation($id:ID!){minimizeComment(input:{subjectId:$id,classifier:RESOLVED}){minimizedComment{isMinimized}}}'\`. \`gh pr view <n> --json comments\` gives its id, and whether it is hidden. \`unminimizeComment\` shows it again.
- **GitLab**: \`glab api --method POST 'projects/:fullpath/merge_requests/<iid>/discussions/<id>/notes' -F body=@<file>\`, then \`glab api --method PUT 'projects/:fullpath/merge_requests/<iid>/discussions/<id>?resolved=true'\`. \`resolved=false\` reopens it.`;
