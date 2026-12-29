import type * as Paseo from "@getpaseo/plugin/client";
import { settingsRpc } from "@getpaseo/plugin";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRpc } from "../../node_modules/@getpaseo/plugin/dist/client/index.js";

// The published package has no code for a few hooks, which the app adds when it loads a plugin. Each one the plugin
// uses gets a stand-in here, beside the package's own. The path goes around the alias that puts this file in its place.
export * from "../../node_modules/@getpaseo/plugin/dist/client/index.js";

// Makes the same calls as Paseo's own hook, so a test's answer plays the settings store too.
export const useSettings: typeof Paseo.useSettings = (definition) => {
  const rpc = settingsRpc(definition.id);
  const read = useRpc(rpc.read);
  const write = useRpc(rpc.write);
  const reset = useRpc(rpc.reset);
  const queries = useQueryClient();
  const queryKey = ["settings", definition.id];
  // Paseo reads them again only when it hears of a change, which a test plays with the window's focus.
  const stored = useQuery({
    queryKey,
    queryFn: () => read({}),
    staleTime: Infinity,
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const change = useMutation({
    mutationFn: async (send: () => ReturnType<typeof write>) => {
      const result = await send();
      if (result.status !== "saved") throw new Error(result.error);
      queries.setQueryData(queryKey, { ...result, status: "ready" });
    },
  });
  const changed = (send: () => ReturnType<typeof write>) =>
    change.mutateAsync(send).then(
      () => true,
      () => false,
    );
  const actions = {
    saving: change.isPending,
    saveError: change.error?.message ?? null,
    save: (values: unknown, revision: string) =>
      changed(async () => write({ revision, values: definition.schema.parse(values) as never })),
    reset: () => changed(() => reset({ revision: stored.data?.revision ?? "" })),
    async reload() {
      change.reset();
      await stored.refetch();
    },
  };
  if (stored.isPending) return { ...actions, status: "loading" };
  if (stored.error) return { ...actions, status: "error", error: stored.error.message };
  if (stored.data.status === "invalid") return { ...actions, ...stored.data };
  return { ...actions, ...stored.data, values: definition.schema.parse(stored.data.values) };
};
