// Prints a probe log in short lines: node dev/probe-view.mjs <file>
import { readFileSync } from "node:fs";
for (const line of readFileSync(process.argv[2], "utf8").trim().split("\n")) {
  const { at = "", instance = "", event, data = {} } = JSON.parse(line);
  if (event === "agent") {
    const rest = {
      status: data.status,
      attention: data.attention,
      perms: data.pendingPermissions,
      marked: "deliverer/run" in data.metadata,
      parent: "paseo.parent-agent-id" in data.labels,
      replies: data.toolReplies,
      turn: data.lastTurn.map((e) => `${e.type}:${(e.text ?? e.status ?? "").trim().slice(0, 60)}`),
      lastError: data.lastError,
    };
    console.log(at, instance, `[${data.why}]`, data.title, JSON.stringify(rest));
  } else console.log(at, instance, event, JSON.stringify(data).slice(0, 260));
}
