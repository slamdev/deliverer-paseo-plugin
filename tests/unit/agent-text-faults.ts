import { parse } from "yaml";
import { z } from "zod";
import { FRONTMATTER } from "../../dev/bundle-agent-texts";
import mustache from "../../server/mustache/mustache.mjs";

const descriptions = z.record(z.string(), z.string()).default({});
const frontmatterSchema = z.strictObject({
  sent: z.string(),
  includes: descriptions,
  values: descriptions,
  usedIn: z.array(z.string()).default([]),
});

function namesIn(tokens: ReturnType<typeof mustache.parse>): { includes: string[]; values: string[] } {
  const includes: string[] = [];
  const values: string[] = [];
  for (const token of tokens) {
    if (token[0] === ">") includes.push(token[1]);
    // `.` is the list item itself, which the description of the list covers.
    if ((token[0] === "name" || token[0] === "&") && token[1] !== ".") values.push(token[1]);
    if (token[0] === "#" || token[0] === "^") {
      const inside = namesIn(token[4]);
      includes.push(...inside.includes);
      values.push(token[1], ...inside.values);
    }
  }
  return { includes, values };
}

function read(name: string, file: string) {
  try {
    const [whole, frontmatter] = FRONTMATTER.exec(file) ?? [];
    if (whole === undefined || frontmatter === undefined) throw new Error("It does not begin with frontmatter");
    const described = frontmatterSchema.parse(parse(frontmatter));
    return { name, described, used: namesIn(mustache.parse(file.slice(whole.length))) };
  } catch (error) {
    throw new Error(`The agent text ${name} cannot be read: ${String(error)}`, { cause: error });
  }
}

/** What is wrong with the frontmatter of these files, given by their names, such as `messages/reminder`. */
export function faultsOf(files: Readonly<Record<string, string>>): string[] {
  const texts = Object.entries(files).map(([name, file]) => read(name, file));
  const faults: string[] = [];
  for (const { name, described, used } of texts) {
    for (const kind of ["includes", "values"] as const) {
      for (const [one, description] of Object.entries(described[kind])) {
        if (!used[kind].includes(one)) faults.push(`${name} does not use “${one}”, which \`${kind}\` describes`);
        const first = texts.find((text) => Object.hasOwn(text.described[kind], one));
        if (first && first.described[kind][one] !== description)
          faults.push(`${name} describes “${one}” differently than ${first.name}`);
      }
      for (const one of new Set(used[kind]))
        if (!Object.hasOwn(described[kind], one))
          faults.push(`${name} uses “${one}”, but \`${kind}\` does not describe it`);
    }
    for (const block of new Set(used.includes))
      if (!(`shared/${block}` in files))
        faults.push(`${name} includes “${block}”, but there is no file shared/${block}`);
    const usedIn = texts.filter((text) => text.used.includes.some((block) => `shared/${block}` === name));
    if (name.startsWith("shared/") && usedIn.length === 0) faults.push(`Nothing includes ${name}`);
    for (const user of usedIn)
      if (!described.usedIn.includes(user.name))
        faults.push(`${name}: \`usedIn\` lacks ${user.name}, which includes it`);
    for (const user of described.usedIn)
      if (!usedIn.some((text) => text.name === user))
        faults.push(`${name}: \`usedIn\` names ${user}, which does not include it`);
  }
  return faults;
}
