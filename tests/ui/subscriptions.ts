import type { PluginSubscriptionContract } from "@getpaseo/plugin";
import type { PluginSubscribe } from "@getpaseo/plugin/client/host";
import { act } from "@testing-library/react";
import type { input as ZodInput, ZodType } from "zod";
import type { SkillsView } from "../../shared/run";

// For made-up runs.
export const triedSkills: SkillsView = {
  from: "tried",
  commit: "0123456789abcdef0123456789abcdef01234567",
  date: "2026-12-24",
};

interface Open {
  name: string;
  input: unknown;
  observer: Parameters<PluginSubscribe>[2];
}

// Plays the server's side of the plugin's subscriptions: each begins with what was last sent, and gets what follows.
export class Subscriptions {
  readonly #open = new Set<Open>();
  readonly #last = new Map<string, unknown>();

  // The inputs of the subscriptions that are open.
  inputs(contract: PluginSubscriptionContract): unknown[] {
    return [...this.#open].filter(({ name }) => name === contract.name).map(({ input }) => input);
  }

  send<Event extends ZodType>(contract: PluginSubscriptionContract<ZodType, Event>, event: ZodInput<Event>): void {
    this.#last.set(contract.name, event);
    this.#tell(contract, ({ observer }) => observer.event(event));
  }

  // Paseo closes a subscription when its handler fails or the plugin stops.
  fail(contract: PluginSubscriptionContract, message: string): void {
    this.#last.delete(contract.name);
    this.#tell(contract, (open) => {
      this.#open.delete(open);
      open.observer.closed(new Error(message));
    });
  }

  #tell({ name }: PluginSubscriptionContract, tell: (open: Open) => void): void {
    act(() => [...this.#open].filter((open) => open.name === name).forEach(tell));
  }

  readonly subscribe: PluginSubscribe = (name, input, observer) => {
    const open = { name, input, observer };
    this.#open.add(open);
    // Never before the subscriber has its handle, as in Paseo.
    const ready = Promise.resolve().then(() => {
      if (this.#open.has(open) && this.#last.has(name)) act(() => observer.event(this.#last.get(name)));
    });
    const release = () => void this.#open.delete(open);
    return Object.assign(release, { ready, release: async () => release() });
  };
}
