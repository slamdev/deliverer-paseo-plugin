import { execFileSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import { devPaseo, state, worktree } from "./paseo";

export default function teardown() {
  for (const log of ["keeper.log", "paseo/daemon.log"]) {
    const from = path.join(state, log);
    if (existsSync(from)) cpSync(from, path.join(worktree, "test-results/paseo", path.basename(log)));
  }
  execFileSync(process.execPath, devPaseo("down"), { stdio: "inherit" });
}
