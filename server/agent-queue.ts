import type { PluginServerContext } from "@getpaseo/plugin/server";

type Agent = ReturnType<PluginServerContext["paseo"]["agents"]["ref"]>;
type Queue = Awaited<ReturnType<Agent["queue"]["list"]>>;

// A message to an agent without a turn can be through the queue before Paseo first tells of that.
const APPEARS_WITHIN_MS = 10_000;

/** Calls `onChange` with each state of an agent's queue until it returns true, or until nothing of interest shows up. */
export function followQueue(
  paseo: PluginServerContext["paseo"],
  agentId: string,
  isOfInterest: (item: Queue["items"][number]) => boolean,
  onChange: (found: Queue["items"]) => boolean,
): void {
  let hasAppeared = false;
  let isDone = false;
  let stop = () => {};
  const finish = () => {
    isDone = true;
    clearTimeout(givesUp);
    stop();
  };
  const givesUp = setTimeout(() => {
    if (!hasAppeared) finish();
  }, APPEARS_WITHIN_MS).unref();
  const look = ({ items }: Queue) => {
    if (isDone) return;
    const found = items.filter(isOfInterest);
    hasAppeared ||= found.length > 0;
    if (hasAppeared && onChange(found)) finish();
  };
  stop = paseo.agents.ref(agentId).queue.subscribe(look, {
    onError: (error) => console.error(`Could not read the queue of agent ${agentId}:`, error),
  });
  // The listener can have been called at once.
  if (isDone) stop();
}
