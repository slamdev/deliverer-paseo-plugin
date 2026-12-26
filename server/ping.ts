import { randomUUID } from "node:crypto";
import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { Ping } from "../shared/ping";

interface NewPing extends Pick<Ping, "agent" | "message"> {
  workspaceId: string;
}

// Lost when the plugin reloads, updates or restarts.
export function createPings() {
  const byWorkspace = new Map<string, Ping[]>();
  return {
    add({ workspaceId, agent, message }: NewPing) {
      const ping = {
        id: randomUUID(),
        message,
        agent,
        sentAt: new Date().toISOString(),
      };
      byWorkspace.set(workspaceId, [
        ping,
        ...(byWorkspace.get(workspaceId) ?? []),
      ]);
    },
    list(workspaceId: string): Ping[] {
      return byWorkspace.get(workspaceId) ?? [];
    },
  };
}

export function createPingTool(pings: ReturnType<typeof createPings>) {
  return defineAgentTool({
    name: "deliverer_ping",
    description:
      "Show the human a short message in this workspace's Deliverer panel.",
    input: z.object({ message: z.string().min(1).max(200) }),
    execute({ message }, { agent }) {
      if (agent.workspaceId === null) {
        return {
          isError: true,
          text: "Not shown: this agent belongs to no workspace, and pings appear in a workspace's panel.",
        };
      }
      pings.add({
        workspaceId: agent.workspaceId,
        agent: { id: agent.id, title: agent.title },
        message,
      });
      return { text: "Shown in the Deliverer panel." };
    },
  });
}
