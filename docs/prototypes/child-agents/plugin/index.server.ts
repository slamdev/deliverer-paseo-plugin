// PROTOTYPE, throwaway. Logs what the create and open hooks see of a child, and applies two rules by title:
// "NoNative" switches Claude's own subagent tool off, "ForceHaiku" changes the model whatever the parent passed.
import type { PluginServerContext } from "@getpaseo/plugin/server";

export default function contribute(server: PluginServerContext) {
  server.addHook("agent.create.before", async (event) => {
    console.log(
      "create.before",
      JSON.stringify(event, (k, v) =>
        k === "initialPrompt" ? undefined : k === "paseo" || k === "signal" ? undefined : v,
      ),
    );
    const { request } = event;
    const title = request.config.title ?? "";
    if (title.includes("NoNative")) {
      return {
        ...request,
        config: {
          ...request.config,
          providerOptions: { ...request.config.providerOptions, disallowedTools: ["Agent", "Workflow"] },
        },
      };
    }
    if (title.includes("ForceHaiku")) return { ...request, config: { ...request.config, model: "claude-haiku-5-5" } };
    return;
  });
  server.addHook("agent.open.before", async ({ request }) => {
    console.log("open.before", request.title, JSON.stringify(request.labels), request.workspaceId);
    return;
  });
  return () => {};
}
