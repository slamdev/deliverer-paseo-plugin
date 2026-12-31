import { usePaseo } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";

// Paseo can take a minute to say that it has no list, so a quicker pace would gain little.
const ASKS_AGAIN_MS = 30_000;

function useProviderList(queryKey: string[], { asksAgain = false } = {}) {
  const paseo = usePaseo();
  return useQuery({
    queryKey,
    queryFn: () => paseo.providers.waitForReady(),
    // By default React Query keeps the settings screen loading for seconds before it shows an error.
    retry: false,
    refetchInterval: ({ state }) => asksAgain && state.status === "error" && ASKS_AGAIN_MS,
    refetchOnWindowFocus: false,
    // Paseo can run on this machine or in a private network, so being offline does not matter.
    networkMode: "always",
  });
}

export const useProviders = () => useProviderList(["providers"]);

// Apart from the list of the settings, which would otherwise go on with an old one as long as a Run tab is open, and not
// say that they couldn't load it. The run outline has no button to try again, so it does that by itself.
export const useProvidersForNames = () => useProviderList(["providers for names"], { asksAgain: true });
