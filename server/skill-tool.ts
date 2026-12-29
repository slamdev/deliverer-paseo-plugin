import path from "node:path";
import { type AgentToolDefinition, defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import { agentText } from "./agent-texts";
import { decode } from "../shared/skills";
import { type SkillCopies, withoutFrontmatter } from "./skills";

const MAIN_FILE = "SKILL.md";

// `copy` names the skills that the agent started with.
export function createSkillTool(copies: SkillCopies, copy: string): AgentToolDefinition {
  return defineAgentTool({
    name: "deliverer_skill",
    description: agentText("tools/skill"),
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
      const link = path.posix.normalize(file.replace(/#.*$/, ""));
      // A file has its decoded name, and the link that the agent takes the path from can be escaped.
      const key = [link, decode(link)].find((one) => Object.hasOwn(files, one));
      const text = key === undefined ? undefined : files[key];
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
