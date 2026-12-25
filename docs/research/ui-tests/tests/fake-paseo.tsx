import type { PluginRpcContract } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
// Private to Paseo's app (its docs forbid it in plugin code), so only tests may import it.
import { PluginRpcProvider } from "@getpaseo/plugin/client/host";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";

export type Invoke = (method: string, input: unknown) => Promise<unknown>;

/** The part of Paseo's provider stack that `useRpc` and React Query need. */
export function renderInPaseo(ui: ReactElement, invoke: Invoke) {
  const subscribe = () => {
    throw new Error("No subscriptions in this test");
  };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PluginRpcProvider invoke={invoke} subscribe={subscribe}>
        {ui}
      </PluginRpcProvider>
    </QueryClientProvider>,
  );
}

/** Answers calls with the plugin's real server entry, in this process and over JSON. */
export function serveInProcess(contribute: (server: PluginServerContext) => unknown): Invoke {
  const handlers = new Map<string, Invoke>();
  contribute({
    handle(contract: PluginRpcContract, handler: (input: unknown) => unknown) {
      handlers.set(contract.name, async (_method, input) => handler(contract.input.parse(input)));
    },
  } as unknown as PluginServerContext);
  return async (method, input) => {
    const handler = handlers.get(method);
    if (!handler) throw new Error(`No handler for ${method}`);
    return JSON.parse(JSON.stringify(await handler(method, JSON.parse(JSON.stringify(input)))));
  };
}

/** Records what the plugin's real client entry registers. */
export function collectContributions(contribute: (client: PluginClientContext) => unknown) {
  type Entry = { kind: string; id: string; Component: React.ComponentType<never> };
  const entries: Entry[] = [];
  contribute(
    new Proxy({} as PluginClientContext, {
      get: (_target, kind) => (entry: Omit<Entry, "kind">) => {
        entries.push({ kind: String(kind), ...entry });
        return () => {};
      },
    }),
  );
  return entries;
}
