// Imports only Node's own modules, also through other files: Paseo runs this in an installation from Git, which has no
// `node_modules`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readSkills } from "../shared/skills.ts";
import { writeGenerated } from "./write-generated.ts";

export function bundleSkills(): void {
  const root = path.resolve(import.meta.dirname, "..");
  const submodule = path.join(root, "vendor/skills");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  // Also when it is there already, because a pull or a switch of branches leaves the old commit checked out.
  git("submodule", "--quiet", "update", "--init", "--", "vendor/skills");
  const [commit, date] = git("-C", submodule, "log", "-1", "--format=%H %cs").trim().split(" ");
  const { skills, missing } = readSkills((file) => {
    const source = path.join(submodule, "skills", file);
    return existsSync(source) ? readFileSync(source, "utf8") : null;
  });
  if (missing.length > 0) throw new Error(`The skills lack ${missing.join(", ")}`);

  writeGenerated("server/skills.generated.json", { commit, date, skills });
  // The client part shows the commit, and has no use for the texts.
  writeGenerated("shared/tried-commit.generated.json", { commit, date });
}

if (import.meta.main) bundleSkills();
