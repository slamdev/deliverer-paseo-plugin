// PROTOTYPE, throwaway. A child of an agent labelled deliverer/stage has to use the row in RULE.
import type { PluginServerContext } from "@getpaseo/plugin/server";

const RULE = { provider: "claude", model: "claude-haiku-5-5", modeId: "auto", thinkingOptionId: "low" };
const PARENT = "paseo.parent-agent-id";

export default function contribute(server: PluginServerContext) {
  server.addHook("agent.create.before", async ({ request }, { paseo }) => {
    const { provider, model, modeId, thinkingOptionId } = request.config;
    let parentWorkspaceId: unknown = null;
    if (request.workspaceId) {
      const ws = await paseo.workspaces.ref(request.workspaceId).refresh();
      parentWorkspaceId = ws ? { parent: ws.parentWorkspaceId ?? null, background: ws.background } : "none";
    }
    const chosen = { provider, model: model ?? null, modeId: modeId ?? null, thinkingOptionId: thinkingOptionId ?? null };
    console.log("CREATE", request.config.title, request.workspaceId, JSON.stringify({ parentWorkspaceId, chosen, metadata: request.metadata }));
    return { ...request, metadata: { ...request.metadata, "deliverer.chosen": chosen } };
  });
  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    const parentId = request.labels[PARENT];
    console.log("OPEN", request.reason, request.title, request.agentId, "parent", parentId ?? "-", JSON.stringify(request.metadata));
    if (request.reason !== "create" || !parentId) return;
    let id: string | undefined = parentId;
    let stage = false;
    while (id) {
      const found: { agent?: { labels?: Record<string, string> } } | null = await paseo.agents.ref(id).refresh();
      const labels: Record<string, string> = found?.agent?.labels ?? {};
      if (labels["deliverer/stage"]) stage = true;
      id = labels[PARENT];
    }
    if (!stage) return;
    const chosen = request.metadata["deliverer.chosen"] as Record<string, unknown>;
    const wrong = Object.entries(RULE).filter(([key, value]) => chosen?.[key] !== value);
    if (wrong.length === 0) return;
    console.log("REFUSED", request.title, JSON.stringify(wrong));
    throw new Error(
      `this agent was not created. Agents under this stage use provider "${RULE.provider}/${RULE.model}" with settings {"modeId":"${RULE.modeId}","thinkingOptionId":"${RULE.thinkingOptionId}"}. Create it again with exactly these.`,
    );
  });
  return () => {};
}
