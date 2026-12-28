import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Reason } from "../shared/run";
import { readSkills, type Skills } from "../shared/skills";
import type { StoredSkills } from "./run-store";
import bundled from "./skills.generated.json";

interface TriedSkills {
  commit: string;
  date: string;
  skills: Skills;
}

export const triedSkills: TriedSkills = bundled;

export function withoutFrontmatter(text: string): string {
  return text.replace(/^---\n.*?\n---\n/s, "").trim();
}

// Copies of whole sets of skills in the plugin's data folder, which outlives an update of the plugin.
export interface SkillCopies {
  // Returns the name of the copy, the same one for the same skills.
  keep(skills: Skills): string;
  read(copy: string): Skills;
}

export function openSkillCopies(dataDir: string): SkillCopies {
  const folder = path.join(dataDir, "skills");
  mkdirSync(folder, { recursive: true });
  const fileOf = (copy: string) => path.join(folder, `${copy}.json`);
  return {
    keep(skills) {
      const text = JSON.stringify(skills);
      const copy = createHash("sha256").update(text).digest("hex");
      const file = fileOf(copy);
      if (!existsSync(file)) {
        // Renamed into place, so that a crash never leaves half of one.
        writeFileSync(`${file}.new`, text);
        renameSync(`${file}.new`, file);
      }
      return copy;
    },
    read: (copy) => JSON.parse(readFileSync(fileOf(copy), "utf8")) as Skills,
  };
}

// The tried skills of the installed version, for an agent that starts now.
export function keepTriedSkills(copies: SkillCopies): StoredSkills {
  const { commit, date, skills } = triedSkills;
  return { from: "tried", commit, date, copy: copies.keep(skills) };
}

// The skills in a directory of the human's own, which is laid out like Matt Pocock's repository.
export function readOwnSkills(directory: string): { skills: Skills; reasons: Reason[] } {
  const refuse = (title: string, detail: string) => ({ skills: {}, reasons: [{ title, detail, inSettings: true }] });
  const isFolder = (folder: string) => statSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false;
  const noDirectory = "The directory of the skills source is missing";
  if (!path.isAbsolute(directory)) {
    return refuse(noDirectory, `“${directory}” is not a full path. Name the directory from the root of the disk on.`);
  }
  if (!isFolder(directory)) {
    return refuse(noDirectory, `“${directory}” does not exist. Create it, or name another directory.`);
  }
  if (!isFolder(path.join(directory, "skills"))) {
    return refuse(
      "Skills are missing",
      `“${directory}” has no folder “skills”. Name the root of a checkout of mattpocock/skills, or a directory with the same folders.`,
    );
  }
  const { skills, missing } = readSkills((file) => {
    const source = path.join(directory, "skills", file);
    if (isFolder(source)) return undefined;
    return statSync(source, { throwIfNoEntry: false })?.isFile() ? readFileSync(source, "utf8") : null;
  });
  if (missing.length === 0) return { skills, reasons: [] };
  const files = missing.map((file) => `skills/${file}`).join(", ");
  return refuse(
    "Skills are missing",
    `The skills source, “${directory}”, lacks these files: ${files}. Add them, or name another directory.`,
  );
}
