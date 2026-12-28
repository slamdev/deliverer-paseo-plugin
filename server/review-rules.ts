import type { PluginServerContext } from "@getpaseo/plugin/server";
import { reviewRulesRpc } from "../shared/review-rules";
import { agentText } from "./agent-texts";

export function handleReviewRules(server: PluginServerContext): void {
  server.handle(reviewRulesRpc, () => ({ text: agentText("shared/review-rules", { branch: "<branch>" }) }));
}
