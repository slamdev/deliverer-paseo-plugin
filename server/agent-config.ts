import type { SettingsRow } from "../shared/settings";
import type { Rows } from "./settings-rows";

// Paseo insists on a model, and reads this name as none: the provider then takes its own default.
const PROVIDERS_CHOICE = "default";

export const providerAndModel = ({ provider, model }: SettingsRow) => `${provider}/${model ?? PROVIDERS_CHOICE}`;

// What an agent is created with beside its model, by the plugin and by an agent that starts a child agent.
export function agentSettings({ mode, thinking }: SettingsRow): { modeId?: string; thinkingOptionId?: string } {
  return {
    ...(mode !== null && { modeId: mode }),
    ...(thinking !== null && { thinkingOptionId: thinking }),
  };
}

// For the shared block that tells an agent how to create its child agents.
export const childAgentValues = ({ children }: Rows) => ({
  childProvider: providerAndModel(children),
  childSettings: JSON.stringify(agentSettings(children)),
});
