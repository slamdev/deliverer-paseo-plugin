// PROTOTYPE for issue 53, not for merging: the two tools a stage agent gets.
import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";

const home = process.env.PASEO_HOME ?? "";
const checkout = path.join(home, "skills-checkout/skills");

export function record(event: Record<string, unknown>): void {
  appendFileSync(
    path.join(home, "proto-events.jsonl"),
    `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`,
  );
}

function skillFolder(name: string): string | undefined {
  if (!/^[a-z-]+$/.test(name)) return undefined;
  return ["engineering", "productivity"]
    .map((group) => path.join(checkout, group, name))
    .find((folder) => existsSync(path.join(folder, "SKILL.md")));
}

export const skillTool = defineAgentTool({
  name: "deliverer_skill",
  description:
    "Load one of this run's skills by name, and get its instructions to follow. Use it wherever a skill says to call the Skill tool. Pass file to get a file the skill links to.",
  input: z.object({ name: z.string(), file: z.string().optional() }),
  execute({ name, file }, { agent }) {
    record({ event: "skill", agent: agent.id, name, file });
    const folder = skillFolder(name);
    if (!folder) return { isError: true, text: `This run has no skill "${name}".` };
    const wanted = path.basename(file ?? "SKILL.md");
    const target = path.join(folder, wanted);
    if (!existsSync(target)) return { isError: true, text: `The skill "${name}" has no file "${wanted}".` };
    const text = readFileSync(target, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "");
    const others = readdirSync(folder).filter((entry) => entry.endsWith(".md") && entry !== "SKILL.md");
    const note = !file && others.length > 0 ? `\n\nFiles of this skill, to load with file: ${others.join(", ")}` : "";
    return { text: text + note };
  },
});

const reported = new Map<string, string>();

export const reportTool = defineAgentTool({
  name: "deliverer_report",
  description:
    "Report the artifact this stage hands on. Call it once, when the stage is finished: the next stage starts right away.",
  input: z.object({ artifact: z.string().min(1).describe("URL or path of the artifact") }),
  execute({ artifact }, { agent }) {
    const first = reported.get(agent.id);
    record({ event: "report", agent: agent.id, artifact, again: first !== undefined });
    if (first !== undefined) {
      return {
        isError: true,
        text: `Not taken: this stage already reported ${first}, and the next stage has started.`,
      };
    }
    reported.set(agent.id, artifact);
    return { text: "Taken. This stage is finished and the next one starts now." };
  },
});
