import { randomUUID } from "node:crypto";
import type { Ping } from "../shared/ping";

interface NewPing extends Pick<Ping, "agent" | "message"> {
  workspaceId: string;
}

// Lost when the plugin reloads, updates or restarts.
export function createPings() {
  const byWorkspace = new Map<string, Ping[]>();
  return {
    add({ workspaceId, agent, message }: NewPing) {
      const ping = { id: randomUUID(), message, agent, sentAt: new Date().toISOString() };
      byWorkspace.set(workspaceId, [ping, ...(byWorkspace.get(workspaceId) ?? [])]);
    },
    list(workspaceId: string): Ping[] {
      return byWorkspace.get(workspaceId) ?? [];
    },
  };
}
