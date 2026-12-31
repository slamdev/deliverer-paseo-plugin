import { usePaseo } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";

// Paseo's list of providers, with their models.
export function useProviders() {
  const paseo = usePaseo();
  return useQuery({
    queryKey: ["providers"],
    queryFn: () => paseo.providers.waitForReady(),
    // By default React Query keeps the settings screen loading for seconds before it shows an error.
    retry: false,
    refetchOnWindowFocus: false,
    // Paseo can run on this machine or in a private network, so being offline does not matter.
    networkMode: "always",
  });
}
