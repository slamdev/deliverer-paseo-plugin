import type { PluginClientContext, PluginSubscriptionHandle } from "@getpaseo/plugin/client";

type Paseo = Pick<PluginClientContext["paseo"], "observeEvents">;

// Calls `connected` each time the page is connected to Paseo, and first at once if it is so already. Without a
// connection, that first time is when the page has it back.
export function onConnect(paseo: Paseo, connected: () => void): () => void {
  // Outside a component, only a subscription to Paseo's own events tells of the connection. Which event doesn't matter.
  const events = paseo.observeEvents(["status.plugin_catalog_changed"]);
  events.subscribe({ snapshot: connected, update() {} });
  return () => void events.release().catch(() => {});
}

// Calls `reconnected` each time but the first. Paseo then opens the subscriptions again that the loss cut off, but not
// one that has ended before. A restart of Paseo ends all of them, because it stops the plugin first and closes the
// connection after that. A reload of the plugin needs nothing: Paseo then runs the client part anew.
export function onReconnect(paseo: Paseo, reconnected: () => void): () => void {
  let connectedBefore = false;
  return onConnect(paseo, () => {
    if (connectedBefore) reconnected();
    connectedBefore = true;
  });
}

// Subscribes for as long as the client part runs, and again after a restart of Paseo.
export function keepSubscribed(paseo: Paseo, subscribe: () => PluginSubscriptionHandle): void {
  function open(): PluginSubscriptionHandle {
    const subscription = subscribe();
    // Refused while the plugin is away.
    subscription.ready.catch(() => {});
    return subscription;
  }
  let current = open();
  onReconnect(paseo, () => {
    current();
    current = open();
  });
}

// Whether a subscription failed only because the plugin is stopped. It then comes back, or Paseo takes everything of
// the plugin off the page. Paseo gives no code for this, only its text, inside a longer one where it refuses a call.
export const isAway = ({ message }: Error): boolean =>
  /\bPlugin (stopped|process exited|is not available): /.test(message);
