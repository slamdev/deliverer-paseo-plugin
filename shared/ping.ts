import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const pingSchema = z.object({
  id: z.string(),
  message: z.string(),
  agent: z.object({ id: z.string(), title: z.string().nullable() }),
  sentAt: z.iso.datetime(),
});

export type Ping = z.infer<typeof pingSchema>;

export const listPingsRpc = defineRpc({
  name: "ping.list",
  input: z.object({ workspaceId: z.string() }),
  // Newest first.
  output: z.object({ pings: z.array(pingSchema) }),
});
