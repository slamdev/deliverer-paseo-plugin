import { caughtCommandsSubscription } from "../../shared/deliver";
import { human, pluginAccount } from "./stand-in/accounts";
import type { FirstMessage } from "./stand-in/paseo";
import { expect, git, test as base } from "./test";

const work = "Visitors book a table";
const command = `/deliver ${work}`;

const file = { type: "text" as const, mimeType: "text/plain" as const, text: "Menu" };
const item = { number: 7, title: "Bookings" };
const issueLink = "https://github.com/some/cafe/issues/7";
const prLink = "https://github.com/some/cafe/pull/7";
const issue = {
  type: "forge_issue" as const,
  mimeType: "application/paseo-forge-issue" as const,
  forge: "github",
  url: issueLink,
  ...item,
};
const pr = {
  type: "forge_change_request" as const,
  mimeType: "application/paseo-forge-change-request" as const,
  forge: "github",
  url: prLink,
  ...item,
};
// GitLab has two addresses for one issue. Its API gives the one or the other, depending on its version.
const gitlabLink = "https://gitlab.com/some/cafe/-/issues/7";
const gitlabWorkItemLink = "https://gitlab.com/some/cafe/-/work_items/7";
const gitlabIssue = { ...issue, forge: "gitlab", url: gitlabLink };
const gitlabWorkItem = { ...issue, forge: "gitlab", url: gitlabWorkItemLink };
const upload = {
  type: "uploaded_file" as const,
  id: "1",
  fileName: "menu.txt",
  mimeType: "text/plain",
  size: 4,
  path: "/uploads/menu.txt",
};
// An item that another plugin offers to attach, and the chat that a fork brings along.
const resource = {
  ...file,
  externalResource: {
    ...item,
    url: "https://x.example/7",
    provider: "x",
    providerLabel: "X",
    resourceType: "issue",
    id: "7",
    identifier: "X-7",
  },
};
const chat = { ...file, contextKind: "chat_history" };
const image = { data: "aGk=", mimeType: "image/png" };

const DENIAL = "The run did not start. Send the command again to start it.";

// Everything the app is told.
const test = base.extend<{ told: { workspaceId: string; work: string }[] }>({
  told: async ({ paseo }, use) => use(paseo.plugin.watch(caughtCommandsSubscription, {}).events),
});

test.for([
  ["in one line", command, work],
  [
    "in several lines",
    `/deliver ${work}\n\n- for up to ten\n- until the day before`,
    `${work}\n\n- for up to ten\n- until the day before`,
  ],
  ["with the work in the next line", `  /deliver\n${work}\n`, work],
] as const)(
  "a command with work goes to the app and not to an agent, %s",
  async ([, prompt, whole], { paseo, told }) => {
    const { workspace, error } = await paseo.createWorkspace({ prompt });
    expect(told).toEqual([{ workspaceId: workspace.id, work: whole }]);
    expect(error).toBe(DENIAL);
    expect(paseo.agents).toEqual([]);
  },
);

// Paseo attaches an issue or a PR by itself when its link is typed.
test.for<[string, string, FirstMessage["attachments"]]>([
  ["an issue", issueLink, [issue]],
  ["a PR", `Go on with ${prLink}.`, [pr]],
  ["an issue and a PR", `${issueLink} as in ${prLink}`, [issue, pr]],
  ["a PR, by the link of one of its pages", `${prLink}/files#top`, [pr]],
  ["an issue, by a link typed another way", "http://www.GitHub.com/Some/Cafe/issues/7", [issue]],
  ["an issue, after the link of another one", `${issueLink}0 and ${issueLink}`, [issue]],
  ["a GitLab issue, by its older address", gitlabLink, [gitlabWorkItem]],
  ["a GitLab issue, by its newer address", gitlabWorkItemLink, [gitlabIssue]],
])("a command with the link of %s in its text takes it attached", async ([, text, attachments], { paseo, told }) => {
  const { workspace, error } = await paseo.createWorkspace({ prompt: `/deliver ${text}`, attachments });
  expect(told).toEqual([{ workspaceId: workspace.id, work: text }]);
  expect(error).toBe(DENIAL);
  expect(paseo.agents).toEqual([]);
});

// The forge gives an attached item its address after the move, while Paseo attaches a typed link that has the old path of
// the remote.
const moved = (item: typeof issue | typeof pr, url: string) => ({ ...item, url });
const movedIssue = moved(issue, "https://github.com/new/bistro/issues/7");
const movedPr = moved(pr, "https://github.com/new/bistro/pull/7");
const movedGitlabIssue = moved(gitlabIssue, "https://git.example.com/new/bistro/-/work_items/7");
const movedGitlabPr = moved({ ...pr, forge: "gitlab" }, "https://git.example.com/new/bistro/-/merge_requests/7");

test.for<[string, string, string, Omit<FirstMessage, "prompt">]>([
  ["an issue", "https://github.com/some/cafe.git", issueLink, { attachments: [movedIssue] }],
  ["a PR", "https://github.com/some/cafe", `Go on with ${prLink}.`, { attachments: [movedPr] }],
  [
    "an issue, in a new worktree",
    "git@github.com:some/cafe.git",
    issueLink,
    { attachments: [movedIssue], isNewWorktree: true },
  ],
  [
    "an issue, by a link typed another way",
    "ssh://git@ssh.github.com:443/Some/Cafe.git",
    "http://GitHub.com/some/cafe/issues/7#top",
    { attachments: [movedIssue] },
  ],
  [
    "a PR, by the link of one of its pages and after that of another one",
    "git@github.com:some/cafe.git",
    `${prLink}0 and ${prLink}/files`,
    { attachments: [movedPr] },
  ],
  [
    "a GitLab issue, with a port in its link",
    "ssh://git@git.example.com:2222/some/group/cafe.git",
    "https://git.example.com:8443/some/group/cafe/-/issues/7",
    { attachments: [movedGitlabIssue] },
  ],
  [
    "a GitLab PR",
    "git@git.example.com:some/cafe.git",
    "https://git.example.com/some/cafe/-/merge_requests/7",
    { attachments: [movedGitlabPr] },
  ],
  [
    "an issue and a PR, one by its old and one by its new address",
    "git@github.com:some/cafe.git",
    `${issueLink} as in ${movedPr.url}`,
    { attachments: [movedIssue, movedPr] },
  ],
])(
  "a command takes %s attached by the link at the remote's old path",
  async ([, remote, text, message], { paseo, workspaceId, told }) => {
    git(paseo.workspace(workspaceId).directory, "remote", "add", "origin", remote);
    const { workspace, error } = await paseo.createWorkspace({ ...message, prompt: `/deliver ${text}` });
    expect(told).toEqual([{ workspaceId: workspace.id, work: text }]);
    expect(error).toBe(DENIAL);
    expect(paseo.agents).toEqual([]);
  },
);

test("the workspace is named after the work", async ({ paseo }) => {
  const { workspace } = await paseo.createWorkspace({ prompt: command });
  expect(workspace.name).toBe(work);
});

test("nothing starts when no app listens", async ({ paseo }) => {
  const { error } = await paseo.createWorkspace({ prompt: command });
  expect(error).toBe(DENIAL);
  expect(paseo.agents).toEqual([]);
});

// Also when it is the same command again.
test("a second message in the workspace reaches its agent", async ({ paseo, told }) => {
  const { workspace } = await paseo.createWorkspace({ prompt: command });
  const agent = await paseo.startAgent(workspace.id, command);
  expect(agent.created.prompt).toBe(command);
  await agent.hear(command);
  expect(told).toHaveLength(1);
});

test.for<[string, FirstMessage]>([
  ["a command from an agent", { prompt: command, from: human, source: "agent" }],
  ["a command from a plugin", { prompt: command, from: pluginAccount("other") }],
  ["a command without work from an agent", { prompt: "/deliver", source: "agent" }],
  ["a command with a file from a plugin", { prompt: command, attachments: [file], from: pluginAccount("other") }],
  ["a command from an agent without a project", { prompt: command, source: "agent", isProjectless: true }],
  ["an ordinary message without a project", { prompt: work, isProjectless: true }],
  ["an ordinary message with an issue", { prompt: work, attachments: [issue] }],
  ["another command", { prompt: `/delivery ${work}` }],
  ["an ordinary message", { prompt: work }],
  ["a message without a text", { prompt: "" }],
  ["an ordinary message with a file", { prompt: work, attachments: [file] }],
  ["an ordinary message with an image", { prompt: work, images: [image] }],
  ["a message with the command further on", { prompt: `Explain ${command}` }],
])("%s reaches an ordinary agent unchanged", async ([, message], { paseo, told }) => {
  const { workspace, error } = await paseo.createWorkspace(message);
  expect(error).toBeUndefined();
  expect(paseo.agents.map(({ workspaceId, created }) => [workspaceId, created.prompt])).toEqual([
    [workspace.id, message.prompt],
  ]);
  expect(told).toEqual([]);
});

const NO_WORK = "Say what to deliver: /deliver <work>";
const NO_PROJECT = "/deliver needs a project, because a run works in its Git repository. Choose one and send again.";
const NO_FILES =
  "/deliver takes no files. Remove them, send again, and attach them in Refine's chat once the run has started.";
const NO_LINK = "/deliver passes on only the text. Put the link of each attached issue or PR into it, and send again.";
const NO_OTHERS =
  "/deliver passes on only the text. Put what matters in the attached chat or plugin item into it, and send again without the attachment.";

test.for<[string, FirstMessage, string]>([
  ["without work", { prompt: "/deliver" }, NO_WORK],
  ["with only white space after it", { prompt: " /deliver \n" }, NO_WORK],
  ["without a project", { prompt: command, isProjectless: true }, NO_PROJECT],
  ["with a file", { prompt: command, attachments: [file] }, NO_FILES],
  ["with an uploaded file", { prompt: command, attachments: [upload] }, NO_FILES],
  ["with an image", { prompt: command, images: [image] }, NO_FILES],
  ["with an issue", { prompt: command, attachments: [issue] }, NO_LINK],
  ["with a PR", { prompt: command, attachments: [pr] }, NO_LINK],
  ["with an issue and the link of another one", { prompt: `/deliver ${issueLink}0`, attachments: [issue] }, NO_LINK],
  [
    "with a GitLab issue and the other address of another one",
    { prompt: `/deliver ${gitlabLink}0`, attachments: [gitlabWorkItem] },
    NO_LINK,
  ],
  [
    "with a GitLab issue and the other address in another repository",
    { prompt: "/deliver https://gitlab.com/some/bar/-/issues/7", attachments: [gitlabWorkItem] },
    NO_LINK,
  ],
  ["with a PR and an issue, and the link of one", { prompt: `/deliver ${prLink}`, attachments: [pr, issue] }, NO_LINK],
  ["with a typed PR and a file", { prompt: `/deliver ${prLink}`, attachments: [pr, file] }, NO_FILES],
  ["with a typed PR and an image", { prompt: `/deliver ${prLink}`, attachments: [pr], images: [image] }, NO_FILES],
  ["with a typed issue and a chat", { prompt: `/deliver ${issueLink}`, attachments: [issue, chat] }, NO_OTHERS],
  ["with a file and a chat", { prompt: command, attachments: [file, chat] }, NO_OTHERS],
  ["with a chat but without a project", { prompt: command, attachments: [chat], isProjectless: true }, NO_OTHERS],
  ["with a chat but without work", { prompt: "/deliver", attachments: [chat] }, NO_OTHERS],
  ["with an issue and a chat", { prompt: command, attachments: [issue, chat] }, NO_OTHERS],
  ["with an item of another plugin", { prompt: command, attachments: [resource] }, NO_OTHERS],
  ["with the item and its link", { prompt: "/deliver https://x.example/7", attachments: [resource] }, NO_OTHERS],
  ["with a forked chat", { prompt: command, attachments: [chat] }, NO_OTHERS],
  ["with a PR and a file", { prompt: command, attachments: [pr, file] }, NO_LINK],
  ["with a PR and an image", { prompt: command, attachments: [pr], images: [image] }, NO_LINK],
  ["without work but with an issue", { prompt: "/deliver", attachments: [issue] }, NO_LINK],
  ["without work but with a PR", { prompt: "/deliver", attachments: [pr] }, NO_LINK],
  ["with an issue but without a project", { prompt: command, attachments: [issue], isProjectless: true }, NO_LINK],
  [
    "with a typed issue but without a project",
    { prompt: `/deliver ${issueLink}`, attachments: [issue], isProjectless: true },
    NO_PROJECT,
  ],
  ["without a project but with a file", { prompt: command, attachments: [file], isProjectless: true }, NO_PROJECT],
  ["without work and without a project", { prompt: "/deliver", isProjectless: true }, NO_WORK],
  ["without work but with a file", { prompt: "/deliver", attachments: [file] }, NO_WORK],
  ["without work but with an image", { prompt: "/deliver", images: [image] }, NO_WORK],
])("a command creates no workspace, %s", async ([, message, text], { paseo, told }) => {
  const before = [...paseo.workspaces];
  await expect(paseo.createWorkspace(message)).rejects.toThrow(new Error(text));
  expect(paseo.workspaces).toEqual(before);
  expect(paseo.agents).toEqual([]);
  expect(told).toEqual([]);
});

test.for<[string, string | null, string]>([
  ["another repository", "git@github.com:some/cafe.git", "https://github.com/some/bar/issues/7"],
  [
    "a repository whose name only begins alike",
    "git@github.com:some/cafe.git",
    "https://github.com/some/cafes/issues/7",
  ],
  ["the same path on another host", "git@github.com:some/cafe.git", "https://example.com/some/cafe/issues/7"],
  ["another number", "git@github.com:some/cafe.git", `${issueLink}0`],
  ["another kind", "git@github.com:some/cafe.git", prLink],
  ["the old path without a remote", null, issueLink],
  ["the old path with a remote that has no address of a forge", "../cafe.git", issueLink],
])(
  "a command with a moved issue and the link of %s creates no workspace",
  async ([, remote, link], { paseo, workspaceId, told }) => {
    if (remote) git(paseo.workspace(workspaceId).directory, "remote", "add", "origin", remote);
    const message = { prompt: `/deliver ${link}`, attachments: [movedIssue] };
    await expect(paseo.createWorkspace(message)).rejects.toThrow(new Error(NO_LINK));
    expect(told).toEqual([]);
  },
);

// Git can't even run there.
test("a command with a moved issue gets the same notice when the project's folder is gone", async ({
  paseo,
  workspaceId,
}) => {
  paseo.workspace(workspaceId).directory += "-gone";
  const message = { prompt: `/deliver ${issueLink}`, attachments: [movedIssue] };
  await expect(paseo.createWorkspace(message)).rejects.toThrow(new Error(NO_LINK));
});

// Paseo gives the text to the terminal program, and the workspace has no draft chat to start a run from.
test.for<[string, FirstMessage]>([
  ["with work", { prompt: command }],
  ["without work", { prompt: "/deliver" }],
  ["without a project", { prompt: command, isProjectless: true }],
])("a command for a terminal is left alone, %s", async ([, message], { paseo, told }) => {
  const { workspace } = await paseo.createWorkspace({ ...message, isForTerminal: true });
  expect(workspace.name).toBe(message.prompt);
  const agent = await paseo.startAgent(workspace.id, command);
  expect(agent.created.prompt).toBe(command);
  expect(told).toEqual([]);
});

// The human types it to an agent there, and it could be anything they are still writing about.
test("a command in a workspace that was created without it reaches the agent", async ({ paseo, workspaceId, told }) => {
  const agent = await paseo.startAgent(workspaceId, command);
  await agent.hear(command);
  expect(told).toEqual([]);
});

// The agent's command came first, so the workspace's first message is over.
test("a command of the human after one from an agent is not caught", async ({ paseo, told }) => {
  const { workspace } = await paseo.createWorkspace({ prompt: command, source: "agent" });
  await paseo.startAgent(workspace.id, command);
  expect(told).toEqual([]);
});
