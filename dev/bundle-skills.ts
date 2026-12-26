// Imports only Node's own modules: Paseo runs this in an installation from Git, which has no `node_modules`.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const SKILLS = [
  "engineering/grill-with-docs",
  "engineering/wayfinder",
  "engineering/to-spec",
  "engineering/to-tickets",
  "engineering/implement-spec",
  "engineering/pr",
  "productivity/grilling",
  "engineering/domain-modeling",
  "engineering/prototype",
  "engineering/research",
  "engineering/tdd",
  "engineering/codebase-design",
  "engineering/code-review",
];

function linkedFiles(markdown: string): string[] {
  const prose = markdown.replaceAll(/^[ \t]*(`{3,}|~{3,})[^]*?^[ \t]*\1[ \t]*$/gm, "").replaceAll(/`[^`\n]*`/g, "");
  return Array.from(prose.matchAll(/\]\(([^)\s#]+)/g), ([, link = ""]) => link).filter(
    (link) => !/^[a-z]+:/i.test(link),
  );
}

export function readSkills(folder: string): Record<string, Record<string, string>> {
  const skills: Record<string, Record<string, string>> = {};
  for (const skill of SKILLS) {
    const name = path.basename(skill);
    const files: Record<string, string> = {};
    const add = (file: string, from: string) => {
      if (file in files) return;
      const source = path.join(folder, skill, file);
      if (!existsSync(source)) throw new Error(`The skill ${name} has no ${path.join(skill, file)}${from}`);
      const text = readFileSync(source, "utf8");
      files[file] = text;
      for (const link of linkedFiles(text)) add(path.join(path.dirname(file), link), `, linked from ${file}`);
    };
    add("SKILL.md", "");
    skills[name] = files;
  }
  return skills;
}

export function bundleSkills(): void {
  const root = path.resolve(import.meta.dirname, "..");
  const submodule = path.join(root, "vendor/skills");
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  // Also when it is there already, because a pull or a switch of branches leaves the old commit checked out.
  git("submodule", "--quiet", "update", "--init", "--", "vendor/skills");
  const [commit, date] = git("-C", submodule, "log", "-1", "--format=%H %cs").trim().split(" ");
  const bundle = { commit, date, skills: readSkills(path.join(submodule, "skills")) };

  // Renamed into place, because another throwaway Paseo of this worktree may be reading it.
  const target = path.join(root, "server/skills.generated.json");
  const unfinished = `${target}.${process.pid}`;
  writeFileSync(unfinished, JSON.stringify(bundle));
  renameSync(unfinished, target);
}

if (import.meta.main) bundleSkills();
