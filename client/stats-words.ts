import { labelOfModel, type Provider } from "../shared/choices";
import type { Cost, StatsView, StatsWithUsesView, Times, Uses } from "../shared/run";

const SEPARATOR = " · ";

function nameUses({ provider, model, thinking }: Uses, providers: Provider[]): string {
  const label = model && labelOfModel(providers, provider, model);
  return [provider, label, thinking].filter(Boolean).join(SEPARATOR);
}

function nameMinutes(count: number): string {
  if (count === 0) return "<1 min";
  const hours = Math.floor(count / 60);
  const minutes = count % 60;
  return [hours && `${hours} h`, minutes && `${minutes} min`].filter(Boolean).join(" ");
}

const nameTimes = ({ working, elapsed }: Times) =>
  working === elapsed ? nameMinutes(working) : `${nameMinutes(working)} of ${nameMinutes(elapsed)}`;

const nameCost = ({ dollars, isComplete }: Cost) =>
  dollars === undefined ? "no cost" : `$${dollars.toFixed(2)}${isComplete ? "" : "+"}`;

// The stats of a phase or of the whole run in words.
export const describeStats = ({ times, cost }: StatsView): string =>
  [times && nameTimes(times), cost && nameCost(cost)].filter(Boolean).join(SEPARATOR);

// The stats of any other line in words. `providers` is empty until Paseo has listed them.
export const describeStatsWithUses = ({ uses, ...stats }: StatsWithUsesView, providers: Provider[]): string =>
  [
    describeStats(stats),
    // Paseo can know one model by several ids.
    [...new Set(uses.map((one) => nameUses(one, providers)))].join(", "),
  ]
    .filter(Boolean)
    .join(SEPARATOR);
