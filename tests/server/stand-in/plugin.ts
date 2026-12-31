import type { PluginRpcContract, PluginSubscriptionContract } from "@getpaseo/plugin";
import type {
  PluginAccessPolicyDecision,
  PluginAccount,
  PluginAgentPermissionDecision,
  PluginArchiveWarning,
  PluginHandlerContext,
  PluginHookPayload,
  PluginHookRequests,
  PluginHookWorkspace,
  PluginHooks,
  PluginServerContext,
  PluginServerContribution,
  PluginSettings,
  PluginSubscriptionContext,
} from "@getpaseo/plugin/server";
import type { input as ZodInput, output as ZodOutput, ZodType } from "zod";
import contribute from "../../../index.server";
import { only } from "../../only";
import { human, own, system } from "./accounts";
import type { Paseo } from "./paseo";

type Api = PluginServerContext["paseo"];
type Hook = (payload: unknown, context: unknown) => Promise<unknown>;
const entry: PluginServerContribution = contribute;
type Handler = (input: unknown, context: PluginSubscriptionContext) => unknown;

// What crosses the border between Paseo and the plugin's process is a copy.
const wire = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value)) as Value;

// Whose doing something is, and by which agent, if any.
export type By = [account?: PluginAccount, origin?: { agentId?: string }];

// The plugin's process: what the server entry has registered, from its start until its stop.
export class Plugin {
  readonly #paseo: Paseo;
  readonly #hooks = new Map<string, Hook[]>();
  readonly #handlers = new Map<string, Handler>();
  readonly #settingsListeners = new Set<() => Promise<void>>();
  readonly #stopped = new AbortController();
  #cleanup: () => void | Promise<void> = () => {};

  private constructor(paseo: Paseo) {
    this.#paseo = paseo;
  }

  static async start(paseo: Paseo): Promise<Plugin> {
    const plugin = new Plugin(paseo);
    const cleanup = await entry(plugin.#context());
    if (typeof cleanup !== "function") throw new Error("The server entry has to return its cleanup");
    plugin.#cleanup = cleanup;
    return plugin;
  }

  // Its client still works during its cleanup, and for a moment after that.
  async stop(): Promise<void> {
    await this.#cleanup();
    await this.#paseo.stopTakes;
    this.#stopped.abort();
  }

  #context(): PluginServerContext {
    return only<PluginServerContext>("server", {
      host: { id: "host-1", label: "Test host" },
      dataDir: this.#paseo.dataDir,
      paseo: this.#revocable(this.#stopped.signal, own),
      notifications: only<PluginServerContext["notifications"]>("notifications", {
        send: async (input) => this.#paseo.notify(wire(input)),
      }),
      addHook: (name, handler) => {
        const handlers = this.#hooks.get(name) ?? [];
        this.#hooks.set(name, [...handlers, handler as unknown as Hook]);
        return () => this.#hooks.set(name, this.#hooks.get(name)?.filter((other) => other !== handler) ?? []);
      },
      handle: (contract: { name: string }, handler: unknown) => {
        if (this.#handlers.has(contract.name)) throw new Error(`Two handlers for ${contract.name}`);
        this.#handlers.set(contract.name, handler as Handler);
      },
      registerSettings: (definition) => {
        type Handle = PluginSettings<typeof definition.schema>;
        const read: Handle["read"] = async () => {
          await this.#paseo.settingsTake;
          if (this.#paseo.cannotReadSettings) throw new Error(this.#paseo.cannotReadSettings);
          const { data, error } = definition.schema.safeParse(wire(this.#paseo.settings));
          if (error) return { status: "invalid", revision: "1", error: error.message };
          return { status: "ready", revision: "1", values: data };
        };
        return only<Handle>("settings", {
          read,
          subscribe: (listener) => {
            const tell = async () => {
              const state = await read();
              // Paseo tells of what it has saved or migrated, and that is always valid.
              if (state.status === "ready") await listener(state);
            };
            this.#settingsListeners.add(tell);
            return () => void this.#settingsListeners.delete(tell);
          },
        });
      },
    });
  }

  // What is sent through it comes from `account`.
  #revocable(end: AbortSignal, account: PluginAccount): Api {
    const { proxy, revoke } = Proxy.revocable(this.#paseo.apiOf(account), {});
    end.addEventListener("abort", revoke, { once: true });
    return proxy;
  }

  // `account` is whoever caused what the hook tells of, and Paseo itself where nobody did.
  #hookContext(account = system, origin: { agentId?: string } = {}) {
    const { signal } = this.#stopped;
    return { paseo: this.#revocable(signal, own), signal, account, origin };
  }

  // A hook that Paseo waits for, and that may change the request.
  async before<Name extends keyof PluginHookRequests>(
    name: Name,
    request: PluginHookRequests[Name],
    ...by: By
  ): Promise<PluginHookRequests[Name]> {
    let current = request;
    for (const hook of this.#hooks.get(name) ?? []) {
      const result = (await hook({ request: current }, this.#hookContext(...by))) as
        | PluginHookRequests[Name]
        | undefined;
      current = { ...current, ...result };
    }
    return current;
  }

  // A denial wins over what other hooks say, and nothing leaves the request to the human.
  async decidePermission(
    payload: PluginHookPayload<"agent.permission.before">,
  ): Promise<PluginAgentPermissionDecision> {
    const decisions: PluginAgentPermissionDecision[] = [];
    for (const hook of this.#hooks.get("agent.permission.before") ?? []) {
      decisions.push((await hook(wire(payload), this.#hookContext())) as PluginAgentPermissionDecision);
    }
    return decisions.find((decision) => decision?.type === "deny") ?? decisions.find(Boolean);
  }

  // Paseo asks before it takes a message for an agent, whoever it is from. Rejects with what the sender is told when a
  // hook denies it, after all of them were asked.
  async admitMessage(request: PluginHookPayload<"agent.message.before">["request"], sender = human): Promise<void> {
    // It reaches the plugin's process on its own, after what came before.
    await new Promise(setImmediate);
    const decisions: PluginAccessPolicyDecision[] = [];
    for (const hook of this.#hooks.get("agent.message.before") ?? []) {
      decisions.push((await hook(wire({ request }), this.#hookContext(sender))) as PluginAccessPolicyDecision);
    }
    const denial = decisions.find((decision) => decision?.type === "deny");
    if (denial?.type === "deny") throw new Error(denial.message ?? "Message blocked by policy");
  }

  // Paseo asks before it archives a workspace, and when it only wants to show what that would do.
  async archiveWarnings(workspace: PluginHookWorkspace): Promise<PluginArchiveWarning[]> {
    const warnings: PluginArchiveWarning[] = [];
    for (const hook of this.#hooks.get("workspace.archive.before") ?? []) {
      const result = (await hook(wire({ workspace }), this.#hookContext())) as { warnings: PluginArchiveWarning[] };
      warnings.push(...result.warnings);
    }
    return warnings;
  }

  // An event that Paseo doesn't wait for: the next one can come before the plugin is done with this one. But each hook
  // for it waits for the one before.
  emit<Name extends keyof PluginHooks>(name: Name, payload: PluginHookPayload<Name>, ...by: By): void {
    const call = async () => {
      for (const hook of this.#hooks.get(name) ?? []) {
        try {
          await hook(wire(payload), this.#hookContext(...by));
        } catch (error) {
          // Paseo only logs it too.
          console.error(`A hook for ${name} failed:`, error);
          // What the process still does after its end is no fault.
          if (!this.#stopped.signal.aborted) this.#paseo.hookErrors.push(error);
        }
      }
    };
    void call();
  }

  // After every change of the plugin's settings.
  tellOfSettings(): void {
    for (const tell of this.#settingsListeners) void tell();
  }

  // A call of the client part.
  async call<Input extends ZodType, Output extends ZodType>(
    contract: PluginRpcContract<Input, Output>,
    input: ZodInput<Input>,
  ): Promise<ZodOutput<Output>> {
    const answered = new AbortController();
    const context: PluginHandlerContext = {
      paseo: this.#revocable(answered.signal, human),
      account: human,
      origin: {},
    };
    // It reaches the plugin's process on its own, after what came before.
    await new Promise(setImmediate);
    try {
      const output = await this.#handler(contract.name)(
        contract.input.parse(wire(input)),
        context as PluginSubscriptionContext,
      );
      return contract.output.parse(wire(output));
    } finally {
      answered.abort();
    }
  }

  // A subscription of the client part. `events` holds everything it was sent so far.
  watch<Input extends ZodType, Event extends ZodType>(
    contract: PluginSubscriptionContract<Input, Event>,
    input: ZodInput<Input>,
  ): { events: ZodOutput<Event>[]; close(): void } {
    const events: ZodOutput<Event>[] = [];
    const closed = new AbortController();
    this.#stopped.signal.addEventListener("abort", () => closed.abort(), { once: true });
    const result = this.#handler(contract.name)(contract.input.parse(wire(input)), {
      paseo: this.#revocable(closed.signal, human),
      account: human,
      origin: {},
      signal: closed.signal,
      push: async (event) => {
        if (!closed.signal.aborted) events.push(contract.event.parse(wire(event)));
      },
    });
    if (typeof result === "function") closed.signal.addEventListener("abort", () => void result(), { once: true });
    if (result instanceof Promise) throw new Error("The stand-in for Paseo has no subscriptions with an async handler");
    return { events, close: () => closed.abort() };
  }

  #handler(name: string): Handler {
    const handler = this.#handlers.get(name);
    if (!handler) throw new Error(`The plugin has no handler for ${name}`);
    return handler;
  }
}
