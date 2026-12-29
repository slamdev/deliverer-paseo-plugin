import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const reviewRulesRpc = defineRpc({
  name: "review.rules",
  input: z.object({}),
  // What a custom reviewer is told after the human's prompt, with `<branch>` in place of the run's branch.
  output: z.object({ text: z.string() }),
});
