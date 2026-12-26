import path from "node:path";
import { type AgentToolDefinition, defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { type SkillCopies, withoutFrontmatter } from "./skills";

const MAIN_FILE = "SKILL.md";

// `copy` names the skills that the agent started with.
export function createSkillTool(copies: SkillCopies, copy: string): AgentToolDefinition {
  return defineAgentTool({
    name: "deliverer_skill",
    description:
      "Get the text of a skill, and follow it. Use this wherever a skill or your task says to call the Skill tool with a name. For a file that the skill links to, pass its path from the link as `file`.",
    input: z.object({ name: z.string(), file: z.string().optional() }),
    execute({ name, file = MAIN_FILE }) {
      const skills = copies.read(copy);
      const files = Object.hasOwn(skills, name) ? skills[name] : undefined;
      if (!files) {
        return {
          isError: true,
          text: `The plugin does not have a skill "${name}". If your own Skill tool has it, use that.`,
        };
      }
      const key = path.posix.normalize(file.replace(/#.*$/, ""));
      const text = Object.hasOwn(files, key) ? files[key] : undefined;
      if (text === undefined) {
        const others =
          Object.keys(files)
            .filter((other) => other !== MAIN_FILE)
            .join(", ") || "none besides its text";
        return { isError: true, text: `The skill "${name}" has no file "${file}". It has: ${others}.` };
      }
      return { text: withoutFrontmatter(text) };
    },
  });
}
