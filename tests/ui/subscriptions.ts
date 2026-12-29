import type { PluginSubscriptionContract } from "@getpaseo/plugin";
import type { PluginPaseoApi } from "@getpaseo/plugin/client";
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

const connected = { requestId: "request-1", subscriptionId: "subscription-1" };

interface Open {
  name: string;
  input: unknown;
  observer: Parameters<PluginSubscribe>[2];
}

type ObserveEvents = PluginPaseoApi["observeEvents"];
type Events = ReturnType<ObserveEvents>;

// Plays the server's side of the plugin's subscriptions: each begins with what was last sent, and gets what follows.
export class Subscriptions {
  readonly #open = new Set<Open>();
  readonly #last = new Map<string, unknown>();
  readonly #watching = new Set<Parameters<Events["subscribe"]>[0]>();
  #away = false;
  #isConnected = true;

  inputs(contract: PluginSubscriptionContract): unknown[] {
    return [...this.#open].filter(({ name }) => name === contract.name).map(({ input }) => input);
  }

  send<Event extends ZodType>(contract: PluginSubscriptionContract<ZodType, Event>, event: ZodInput<Event>): void {
    this.#last.set(contract.name, event);
    this.#tell(contract, ({ observer }) => observer.event(event));
  }

  // Paseo closes a subscription when its handler fails.
  fail(contract: PluginSubscriptionContract, message: string): void {
    this.#last.delete(contract.name);
    this.#tell(contract, (open) => {
      this.#open.delete(open);
      open.observer.closed(new Error(message));
    });
  }

  // How a restart of Paseo and a reload of the plugin begin. Until the plugin is back, Paseo refuses what is new.
  stopPlugin(): void {
    this.#away = true;
    act(() => {
      for (const open of this.#open) {
        this.#open.delete(open);
        open.observer.closed(new Error("Plugin stopped: deliverer"));
      }
    });
  }

  // What is opened from now on hears of no connection before the page has it back.
  loseConnection(): void {
    this.#isConnected = false;
  }

  // The page connects again, and the plugin runs. A restart of Paseo ends like this too.
  reconnect(): void {
    this.#away = false;
    this.#isConnected = true;
    act(() => this.#watching.forEach((observer) => observer.snapshot(connected)));
  }

  // A subscription to Paseo's own events, which tells of each connection.
  readonly observeEvents: ObserveEvents = () => {
    const ready = Promise.resolve(connected);
    const { promise: closed, resolve: close } = Promise.withResolvers<void>();
    const own = new Set<() => void>();
    return {
      subscriptionId: connected.subscriptionId,
      ready,
      closed,
      subscribe: (observer) => {
        this.#watching.add(observer);
        void ready.then(() => this.#isConnected && observer.snapshot(connected));
        const stop = () => void this.#watching.delete(observer);
        own.add(stop);
        return stop;
      },
      release: async () => {
        own.forEach((stop) => stop());
        close();
      },
    };
  };

  #tell({ name }: PluginSubscriptionContract, tell: (open: Open) => void): void {
    act(() => [...this.#open].filter((open) => open.name === name).forEach(tell));
  }

  readonly subscribe: PluginSubscribe = (name, input, observer) => {
    const open = { name, input, observer };
    if (!this.#away) this.#open.add(open);
    // Never before the subscriber has its handle, as in Paseo.
    const ready = Promise.resolve().then(() => {
      if (this.#away) {
        const refusal = new Error("Request failed: Plugin is not available: deliverer");
        act(() => observer.closed(refusal));
        throw refusal;
      }
      if (this.#open.has(open) && this.#last.has(name)) act(() => observer.event(this.#last.get(name)));
    });
    const release = () => void this.#open.delete(open);
    return Object.assign(release, { ready, release: async () => release() });
  };
}
