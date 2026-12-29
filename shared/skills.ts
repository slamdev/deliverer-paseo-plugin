// The 13 skills that a run uses, each with its folder in Matt Pocock's repository.
const SKILLS = {
  wayfinder: "engineering",
  "to-spec": "engineering",
  "to-tickets": "engineering",
  "implement-spec": "engineering",
  implement: "engineering",
  pr: "engineering",
  grilling: "productivity",
  "domain-modeling": "engineering",
  prototype: "engineering",
  research: "engineering",
  tdd: "engineering",
  "codebase-design": "engineering",
  "code-review": "engineering",
};

// By skill name, then by the file's path in the skill's folder.
export type Skills = Record<string, Record<string, string>>;

function linkedFiles(markdown: string): string[] {
  const prose = markdown.replaceAll(/^[ \t]*(`{3,}|~{3,})[^]*?^[ \t]*\1[ \t]*$/gm, "").replaceAll(/`[^`\n]*`/g, "");
  return Array.from(prose.matchAll(/\]\((?:<([^>\n]*)>|([^)\s]+))/g), ([, bracketed, plain = ""]) =>
    decode((bracketed ?? plain).replace(/#.*$/, "")),
  ).filter((link) => link !== "" && !/^(?:[a-z][a-z+.-]*:|\/)/i.test(link));
}

export function decode(link: string): string {
  try {
    return decodeURIComponent(link);
  } catch {
    return link;
  }
}

// Written out, because Paseo allows no module of Node in this folder.
function follow(link: string, from: string): string {
  const place = from.split("/").slice(0, -1);
  for (const part of link.split("/")) {
    if (part === ".." && place.length > 0 && place.at(-1) !== "..") place.pop();
    else if (part !== "." && part !== "") place.push(part);
  }
  return place.join("/");
}

// `read` gives the text of a file in the folder `skills` of a checkout of that repository, `undefined` for a folder, or
// `null` when there is neither.
// `missing` names every file there that a run would need.
export function readSkills(read: (file: string) => string | null | undefined): { skills: Skills; missing: string[] } {
  const skills: Skills = {};
  // By file, with the one that links to it first.
  const missing = new Map<string, string | null>();
  for (const [name, group] of Object.entries(SKILLS)) {
    const files: Record<string, string> = {};
    const add = (file: string, linkedFrom: string | null) => {
      if (file in files) return;
      const place = `${group}/${name}/${file}`;
      const text = read(place);
      if (text === undefined) return;
      if (text === null) {
        if (!missing.has(place)) missing.set(place, linkedFrom);
        return;
      }
      files[file] = text;
      // In a script or an HTML template, code can look like a link.
      if (!file.endsWith(".md")) return;
      for (const link of linkedFiles(text)) add(follow(link, file), file);
    };
    add("SKILL.md", null);
    skills[name] = files;
  }
  const named = Array.from(missing, ([file, from]) => (from === null ? file : `${file} (linked from ${from})`));
  return { skills, missing: named };
}
