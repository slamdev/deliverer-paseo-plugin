import { appendFile } from "node:fs/promises";
import { z } from "zod";
import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { runAcpProvider } from "@getpaseo/plugin/server/acp";

const reportResult = defineAgentTool({
  name: "report_result",
  description: "Report this agent's artifact.",
  input: z.object({ artifact: z.string() }),
  async execute({ artifact }, { agent }) {
    await appendFile(process.env.PROOF_LOG!, `${JSON.stringify({ artifact, agent })}\n`);
    return { text: "recorded" };
  },
});

export default function contribute(server: PluginServerContext) {
  // The same agent command as the config.json provider, registered from plugin code instead.
  server.registerProvider(
    runAcpProvider({
      id: "fake-by-plugin",
      label: "Fake agent (runAcpProvider)",
      command: [process.env.PROOF_NODE!, process.env.PROOF_AGENT!],
    }),
  );
  server.addHook("agent.open.before", async ({ request }) => {
    if (!request.provider.startsWith("fake")) return;
    return { ...request, tools: [...request.tools, reportResult] };
  });
  return () => {};
}
