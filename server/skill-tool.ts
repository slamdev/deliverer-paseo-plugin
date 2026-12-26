import path from "node:path";
import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { triedSkills, withoutFrontmatter } from "./skills";

const MAIN_FILE = "SKILL.md";
const skills = new Map(
  Object.entries(triedSkills.skills).map(([name, files]) => [name, new Map(Object.entries(files))]),
);

export const skillTool = defineAgentTool({
  name: "deliverer_skill",
  description:
    "Get the text of a skill, and follow it. Use this wherever a skill or your task says to call the Skill tool with a name. For a file that the skill links to, pass its path from the link as `file`.",
  input: z.object({ name: z.string(), file: z.string().optional() }),
  execute({ name, file = MAIN_FILE }) {
    const files = skills.get(name);
    if (!files) {
      return {
        isError: true,
        text: `The plugin does not have a skill "${name}". If your own Skill tool has it, use that.`,
      };
    }
    const text = files.get(path.posix.normalize(file.replace(/#.*$/, "")));
    if (text === undefined) {
      const others = [...files.keys()].filter((key) => key !== MAIN_FILE).join(", ") || "none besides its text";
      return { isError: true, text: `The skill "${name}" has no file "${file}". It has: ${others}.` };
    }
    return { text: withoutFrontmatter(text) };
  },
});
