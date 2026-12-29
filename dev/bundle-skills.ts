// Imports only Node's own modules, also through other files: Paseo runs this in an installation from Git, which has no
// `node_modules`.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { readSkills } from "../shared/skills.ts";
import "./without-outer-git.ts";
import { writeGenerated } from "./write-generated.ts";

export function bundleSkills(): void {
  const root = path.resolve(import.meta.dirname, "..");
  const submodule = path.join(root, "vendor/skills");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  // A pull or a switch of branches leaves the old commit checked out. The status begins with a space only if that is
  // not so. An update locks the submodule's configuration even then, so the test run's Paseos, which start at the same
  // time, would fail on each other's lock.
  if (!git("submodule", "status", "--", "vendor/skills").startsWith(" ")) {
    git("submodule", "--quiet", "update", "--init", "--", "vendor/skills");
  }
  const [commit, date] = git("-C", submodule, "log", "-1", "--format=%H %cs").trim().split(" ");
  const { skills, missing } = readSkills((file) => {
    const source = path.join(submodule, "skills", file);
    const found = statSync(source, { throwIfNoEntry: false });
    if (found?.isDirectory()) return undefined;
    return found ? readFileSync(source, "utf8") : null;
  });
  if (missing.length > 0) throw new Error(`The skills lack ${missing.join(", ")}`);

  writeGenerated("server/skills.generated.json", { commit, date, skills });
  // The client part shows the commit, and has no use for the texts.
  writeGenerated("shared/tried-commit.generated.json", { commit, date });
}
