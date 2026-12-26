import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { devPaseo, state } from "./paseo";

export default function setup() {
  // An interrupted run can have left its Paseo behind.
  execFileSync(process.execPath, devPaseo("down"), { stdio: "inherit" });
  execFileSync(process.execPath, devPaseo("up", "--with", "fake"), { stdio: "inherit" });
  // Where Paseo keeps what the settings screen saves. Every run needs the Default row.
  const settings = path.join(state, "paseo/plugin-settings/deliverer/settings.json");
  mkdirSync(path.dirname(settings), { recursive: true });
  const fake = { provider: "fake", model: "large", thinking: null, mode: "default" };
  writeFileSync(settings, JSON.stringify({ version: 1, values: { rows: { default: fake } } }));
}
