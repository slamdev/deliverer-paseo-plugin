// node dev/show.mjs <log>: the log as one short line per event.
import { readFileSync } from "node:fs";
for (const line of readFileSync(process.argv[2], "utf8").trim().split("\n")) {
  const { ms, event, data } = JSON.parse(line);
  let d = data;
  if (event.startsWith("TURN STARTS")) d = "";
  if (event.startsWith("TURN ENDS")) {
    const i = data.first?.item ?? {};
    d = `${data.outcome.kind}, began with ${i.type} ${i.name ?? ""} ${(i.text ?? "").slice(0, 50).replaceAll("\n", "\\n")}`;
  }
  if (event.startsWith("message.before")) d = data.source;
  console.log(String(ms).padStart(6), event, typeof d === "object" ? JSON.stringify(d) : (d ?? ""));
}
