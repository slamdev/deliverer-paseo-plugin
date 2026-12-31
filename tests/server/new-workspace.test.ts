import { caughtCommandsSubscription } from "../../shared/deliver";
import { human, pluginAccount } from "./stand-in/accounts";
import type { FirstMessage } from "./stand-in/paseo";
import { expect, test as base } from "./test";

const work = "Visitors book a table";
const command = `/deliver ${work}`;

const file = { type: "text" as const, mimeType: "text/plain" as const, text: "Menu" };
const image = { data: "aGk=", mimeType: "image/png" };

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
    // Paseo ignores a denial of more than 400 characters.
    expect(error).toBe("The run did not start. Send the command again to start it.");
    expect(paseo.agents).toEqual([]);
  },
);

test("the workspace is named after the work", async ({ paseo }) => {
  const { workspace } = await paseo.createWorkspace({ prompt: command });
  expect(workspace.name).toBe(work);
});

test("nothing starts when no app listens", async ({ paseo }) => {
  const { error } = await paseo.createWorkspace({ prompt: command });
  expect(error).toBe("The run did not start. Send the command again to start it.");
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
const NO_FILES =
  "/deliver takes no files. Remove them, send again, and attach them in Refine's chat once the run has started.";

test.for<[string, FirstMessage, string]>([
  ["without work", { prompt: "/deliver" }, NO_WORK],
  ["with only white space after it", { prompt: " /deliver \n" }, NO_WORK],
  ["with a file", { prompt: command, attachments: [file] }, NO_FILES],
  ["with an image", { prompt: command, images: [image] }, NO_FILES],
  ["without work but with a file", { prompt: "/deliver", attachments: [file] }, NO_WORK],
  ["without work but with an image", { prompt: "/deliver", images: [image] }, NO_WORK],
])("a command creates no workspace, %s", async ([, message, text], { paseo, told }) => {
  const before = [...paseo.workspaces];
  await expect(paseo.createWorkspace(message)).rejects.toThrow(new Error(text));
  expect(paseo.workspaces).toEqual(before);
  expect(paseo.agents).toEqual([]);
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
