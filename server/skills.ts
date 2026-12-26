import bundled from "./skills.generated.json";

interface TriedSkills {
  commit: string;
  date: string;
  // By skill name, then by the file's path in the skill's folder.
  skills: Record<string, Record<string, string>>;
}

export const triedSkills: TriedSkills = bundled;

export function withoutFrontmatter(text: string): string {
  return text.replace(/^---\n.*?\n---\n/s, "").trim();
}
