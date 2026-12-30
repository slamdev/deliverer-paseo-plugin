import { labelOfModel, type Provider } from "../shared/choices";
import type { StatsView, Uses } from "../shared/run";

const SEPARATOR = " · ";

function nameUses({ provider, model, thinking }: Uses, providers: Provider[]): string {
  const label = model && labelOfModel(providers, provider, model);
  return [provider, label, thinking].filter(Boolean).join(SEPARATOR);
}

// The stats of any line in words. `providers` is empty until Paseo has listed them.
export const describeStats = ({ uses }: StatsView, providers: Provider[]): string =>
  // Paseo can know one model by several ids.
  [...new Set(uses.map((one) => nameUses(one, providers)))].join(", ");
