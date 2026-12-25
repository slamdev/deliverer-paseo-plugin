import { type PluginWorkspacePanelProps, useRpc } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { listPingsRpc } from "../shared/ping";

export function PingPanel({ theme, layout, workspaceId }: PluginWorkspacePanelProps) {
  const listPings = useRpc(listPingsRpc);
  const { data, error, isFetching, isPending, refetch } = useQuery({
    queryKey: ["pings", workspaceId],
    queryFn: () => listPings({ workspaceId }),
    // By default React Query keeps the panel loading for seven seconds before it shows an error.
    retry: false,
    refetchOnWindowFocus: false,
    // Paseo can run on this machine or in a private network, so being offline does not matter.
    networkMode: "always",
  });
  const styles = useMemo(() => {
    const { colors, fontSize } = theme;
    const padding = layout.compact ? 16 : 24;
    return {
      panel: { flex: 1, backgroundColor: colors.surface0 },
      header: { alignItems: "flex-end", paddingHorizontal: padding, paddingVertical: 12 },
      refresh: {
        minHeight: layout.compact ? 44 : 32,
        justifyContent: "center",
        paddingHorizontal: 12,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 8,
      },
      error: { gap: 4, paddingHorizontal: padding, paddingBottom: 12 },
      errorTitle: { color: colors.statusDanger, fontSize: fontSize?.base ?? 14 },
      body: { flex: 1 },
      list: { paddingHorizontal: padding, paddingBottom: padding },
      ping: { gap: 4, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border },
      text: { color: colors.foreground, fontSize: fontSize?.base ?? 14 },
      muted: { color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 },
      detail: { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 },
    } as const;
  }, [theme, layout.compact]);

  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" disabled={isFetching} onPress={() => refetch()} style={styles.refresh}>
          <Text style={isFetching ? styles.muted : styles.text}>Refresh</Text>
        </Pressable>
      </View>
      {error && (
        <View style={styles.error}>
          <Text style={styles.errorTitle}>Could not load the pings</Text>
          <Text style={styles.detail}>{error.message}</Text>
        </View>
      )}
      {/* Loading covers the view it is in, so it gets one without the header. */}
      <View style={styles.body}>
        {isPending ? (
          <Loading />
        ) : (
          <ScrollView contentContainerStyle={styles.list}>
            {!error && data?.pings.length === 0 && <Text style={styles.muted}>No pings yet</Text>}
            {data?.pings.map(({ id, message, agent, sentAt }) => (
              <View key={id} style={styles.ping}>
                <Text style={styles.text}>{message}</Text>
                <Text style={styles.detail}>
                  {agent.title ?? agent.id} · {new Date(sentAt).toLocaleString()}
                </Text>
              </View>
            ))}
          </ScrollView>
        )}
      </View>
    </View>
  );
}
