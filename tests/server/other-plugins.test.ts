import { continueRunRpc, startRunRpc, stopRunRpc } from "../../shared/run";
import { human, own, pluginAccount, schedule } from "./stand-in/accounts";
import type { Agent } from "./stand-in/agents";
import { expect, test as base } from "./test";

const work = "Visitors leave their address to get the newsletter";
const otherPlugin = pluginAccount("other");
const failure = { kind: "failed" as const, error: { message: "You've hit your limit" } };

// Written out, so that the tests compare with a text that doesn't come from the plugin.
const REMINDER =
  "Your turn ended without a question and without a report. If you need the user, ask with `deliverer_ask`. If this stage is finished, call `deliverer_report`. Otherwise carry on, or end your turn again if you are only waiting for a command that still runs.";

// Word for word from the spec of Continue.
const STOPPED =
  "The user stopped this run and has now continued it. Carry on where you left off. A command that was cut off has to be started again.";

// Time for what must not happen, longer than the plugin takes to remind or stop an agent.
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 300));

const heard = (agent: Agent) => agent.messages.map(({ text }) => text);

const test = base.extend<{ refine: Agent; stop: () => Promise<void>; goOn: () => Promise<void> }>({
  refine: async ({ paseo, workspaceId }, use) => {
    await paseo.plugin.call(startRunRpc, { workspaceId, work });
    await use(await paseo.waitForAgent("Refine"));
  },
  // Until every agent has stopped.
  stop: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(stopRunRpc, { workspaceId });
      await expect.poll(() => paseo.agents.some(({ isInTurn }) => isInTurn)).toBe(false);
    }),
  goOn: async ({ paseo, workspaceId }, use) =>
    use(async () => {
      await paseo.plugin.call(continueRunRpc, { workspaceId });
    }),
});

test("an agent that another plugin brought back is reminded when it stops without a report", async ({ refine }) => {
  refine.endTurn(failure);
  await refine.hear("Continue", { from: otherPlugin });
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

test("an agent whose answer to the human the failure had cut off is reminded too", async ({ refine }) => {
  await refine.hear("What is the plan?");
  refine.endTurn(failure);
  await refine.hear("Continue", { from: otherPlugin });
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

test("an agent whose answer to the human the other plugin cut off is reminded too", async ({ refine }) => {
  await refine.hear("What is the plan?");
  await refine.hear("Continue", { from: otherPlugin });
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
});

test("an agent that was reminded already is not reminded again", async ({ refine }) => {
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
  refine.startTurn(own);
  refine.endTurn(failure);
  await refine.hear("Continue", { from: otherPlugin });
  refine.endTurn();
  await aWhile();
  expect(heard(refine)).toEqual([REMINDER]);
});

// Such a client is of the human's own account.
test("a message of the human through a plugin's client part counts as theirs", async ({ paseo, refine }) => {
  refine.endTurn(failure);
  await paseo.apiOf(human).agents.ref(refine.id).send("What is the plan?");
  refine.startTurn(human);
  refine.endTurn();
  await aWhile();
  expect(heard(refine)).toEqual(["What is the plan?"]);
});

test("a service that is no plugin counts as before", async ({ refine }) => {
  refine.endTurn(failure);
  await refine.hear("What is the plan?", { from: schedule });
  refine.endTurn();
  await aWhile();
  expect(heard(refine)).toEqual([]);
});

test("another plugin's message starts no turn that lasts in a stopped run, and Continue tells the agent of the stop", async ({
  refine,
  stop,
  goOn,
}) => {
  const child = await refine.createChild({ title: "Explore", provider: "fake/large" });
  child.endTurn(failure);
  refine.endTurn({ kind: "canceled", reason: "Interrupted" });
  await stop();
  // Neither is at work, so without that message Continue would tell only the child agent, and of its failure.
  for (const agent of [refine, child]) {
    await agent.hear("Continue", { from: otherPlugin });
    await expect.poll(() => agent.isInTurn).toBe(false);
  }
  await goOn();
  await expect.poll(() => heard(child)).toEqual([STOPPED]);
  await expect.poll(() => heard(refine)).toContainEqual(expect.stringContaining(STOPPED));
});

test("another plugin's message that cuts off an answer in a stopped run is stopped too", async ({ refine, stop }) => {
  await stop();
  await refine.hear("What is the plan?");
  await aWhile();
  expect(refine.isInTurn).toBe(true);
  await refine.hear("Continue", { from: otherPlugin });
  await expect.poll(() => refine.isInTurn).toBe(false);
});

for (const [when, end] of [
  ["cuts off that plugin's turn", false],
  ["comes after that plugin's turn", true],
] as const) {
  test(`the human's message that waited while another plugin wrote is answered in a stopped run when it ${when}`, async ({
    refine,
    stop,
  }) => {
    await stop();
    await refine.hear("What is the plan?", {
      meanwhile: async () => {
        await refine.hear("Continue", { from: otherPlugin });
        if (end) refine.endTurn();
      },
    });
    await aWhile();
    expect(refine.isInTurn).toBe(true);
  });
}

// Paseo puts it into the turn that has begun meanwhile, so no other turn is a reply.
test("a message into a turn that the plugin's own message starts is answered by that turn", async ({ refine }) => {
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER]);
  await refine.hear("Use the old address", { into: "running turn", meanwhile: () => refine.startTurn(own) });
  refine.endTurn();
  await aWhile();
  expect(heard(refine)).toEqual([REMINDER]);
  refine.startTurn();
  refine.endTurn();
  await expect.poll(() => heard(refine)).toEqual([REMINDER, REMINDER]);
});
