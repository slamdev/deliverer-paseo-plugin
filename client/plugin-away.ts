import type { PluginClientContext } from "@getpaseo/plugin/client";

// Calls `reconnected` each time the page has its lost connection to Paseo back. Paseo then opens the subscriptions
// again that the loss cut off, but not one that has ended before. A restart of Paseo ends all of them, because it stops
// the plugin first and closes the connection after that. A reload of the plugin needs nothing: Paseo then runs the
// client part anew.
export function onReconnect(
  paseo: Pick<PluginClientContext["paseo"], "observeEvents">,
  reconnected: () => void,
): () => void {
  // Outside a component, only a subscription to Paseo's own events tells of the connection. Which event doesn't matter.
  const events = paseo.observeEvents(["status.plugin_catalog_changed"]);
  let connectedBefore = false;
  events.subscribe({
    snapshot() {
      if (connectedBefore) reconnected();
      connectedBefore = true;
    },
    update() {},
  });
  return () => void events.release().catch(() => {});
}

// Whether a subscription failed only because the plugin is stopped. It then comes back, or Paseo takes everything of
// the plugin off the page. Paseo gives no code for this, only its text, inside a longer one where it refuses a call.
export const isAway = ({ message }: Error): boolean =>
  /\bPlugin (stopped|process exited|is not available): /.test(message);
