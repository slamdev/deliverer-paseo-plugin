import type { PluginAccount } from "@getpaseo/plugin/server";

const account = (id: string, label: string, service: boolean): PluginAccount => ({
  id,
  service,
  label,
  permissions: [],
  metadata: {},
});

export const human = account("owner", "Owner", false);

// Paseo itself, such as when it wakes an agent with news of a child agent.
export const system = account("system", "System", true);

// No plugin and no human, but marked as a service like a plugin.
export const schedule = account("schedule", "Schedule", true);

export const pluginAccount = (id: string) => account(`plugin:${id}`, id, true);

// The account of the plugin under test.
export const own = pluginAccount("deliverer");
