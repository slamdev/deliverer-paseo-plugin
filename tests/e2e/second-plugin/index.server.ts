import type { PluginServerContext } from "@getpaseo/plugin/server";

// Tells every agent whose turn failed to continue, as a plugin does that has moved the agent to another account.
export default function contribute(server: PluginServerContext) {
  server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
    if (outcome.kind === "failed") await paseo.agents.ref(agent.id).send("Continue after the limit");
  });
  return () => {};
}
