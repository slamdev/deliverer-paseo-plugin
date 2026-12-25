import { execFileSync } from "node:child_process";
import { devPaseo } from "./paseo";

export default function setup() {
  // An interrupted run can have left its Paseo behind.
  execFileSync(process.execPath, devPaseo("down"), { stdio: "inherit" });
  execFileSync(process.execPath, devPaseo("up", "--with", "fake"), { stdio: "inherit" });
}
