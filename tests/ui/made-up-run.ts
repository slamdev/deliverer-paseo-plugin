import { screen, within } from "@testing-library/react";
import type { AgentView } from "../../shared/run";
import { triedSkills } from "./subscriptions";

/** An agent of a made-up run, which has its name for its id. */
export const agent = (name: string, state: AgentView["state"], more: Partial<AgentView> = {}): AgentView => ({
  id: name,
  name,
  state,
  failure: [],
  startedWith: "",
  skills: triedSkills,
  created: true,
  round: null,
  sentRounds: [],
  children: [],
  ...more,
});

export const outline = () => within(screen.getByRole("group", { name: "Run outline" }));

/** What each line of the run outline shows. */
export const lines = () =>
  outline()
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);
