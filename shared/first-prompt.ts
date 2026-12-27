const START = "# This run\n\nYou are one stage of an automatic run.";

// A chat doesn't say which of its messages is the first prompt of a stage agent, and the prompt begins with the skill's
// own text, if the stage has a skill. So this is where the suffix begins, in as few words as are still unmistakable: a
// chat keeps the prompt of the version that wrote it.
export function isFirstPrompt(message: string): boolean {
  return message.startsWith(START) || message.includes(`\n\n---\n\n${START}`);
}
