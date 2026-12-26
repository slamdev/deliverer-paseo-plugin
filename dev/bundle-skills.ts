import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const root = "server/matt-skills";
const names = [
  "grill-with-docs",
  "wayfinder",
  "to-spec",
  "to-tickets",
  "implement-spec",
  "pr",
  "domain-modeling",
  "prototype",
  "research",
  "tdd",
  "codebase-design",
  "code-review",
].map((name) => `engineering/${name}`);
names.push("productivity/grilling");

const files: Record<string, string> = {};
for (const name of names) {
  const folder = join(root, "skills", name);
  if (!existsSync(join(folder, "SKILL.md"))) throw new Error(`The skill ${name} is missing`);
  for (const file of readdirSync(folder)) {
    if (file.endsWith(".md")) files[`${name}/${file}`] = readFileSync(join(folder, file), "utf8");
  }
}
for (const [file, text] of Object.entries(files)) {
  for (const [, link] of text.replaceAll(/^```[^]*?^```/gm, "").matchAll(/\]\((\.[^)#]+\.md)/g)) {
    const target = normalize(join(dirname(file), link ?? ""));
    if (!existsSync(join(root, "skills", target))) throw new Error(`${file} links to ${target}, which is missing`);
  }
}
const [commit, date] = execFileSync("git", ["-C", root, "log", "-1", "--format=%H %cs"], { encoding: "utf8" })
  .trim()
  .split(" ");
writeFileSync("server/skills.generated.json", JSON.stringify({ commit, date, files }));
console.log(`${Object.keys(files).length} files of ${commit}`);
