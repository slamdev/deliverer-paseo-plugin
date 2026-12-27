const START = "# This run\n\nYou are one stage of an automatic run.";

// How the handoff suffix of a stage without a skill begins. It is that stage's whole first prompt.
export const RUN_WITHOUT_SKILL = `${START} A fresh agent does each stage, and the next one sees only the artifact you hand on, nothing of this conversation.`;

// How that of every other stage begins.
export const RUN = `${RUN_WITHOUT_SKILL} The text above is a skill. Where the rules below differ from it, the rules below hold.`;

// A chat doesn't say which of its messages is the first prompt of a stage agent, and the prompt begins with the skill's
// own text, if the stage has a skill. So this is where the suffix begins, in as few words as are still unmistakable: a
// chat keeps the prompt of the version that wrote it.
export function isFirstPrompt(message: string): boolean {
  return message.startsWith(START) || message.includes(`\n\n---\n\n${START}`);
}
