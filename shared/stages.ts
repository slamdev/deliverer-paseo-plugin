// In the order of a run. One without a map skips Work the map, and one whose switch is off skips Review.
export const STAGE_NAMES = {
  refine: "Refine",
  workTheMap: "Work the map",
  spec: "Spec",
  trim: "Trim",
  tickets: "Tickets",
  implement: "Implement",
  settle: "Settle",
  review: "Review",
  pr: "PR",
} as const;

export type StageId = keyof typeof STAGE_NAMES;

export const STAGE_IDS = Object.keys(STAGE_NAMES) as [StageId, ...StageId[]];

interface Reporting {
  stage: StageId;
  // Whether it has reported and that turn has ended.
  finished: boolean;
}

// Whether no stage follows what this agent has reported.
export const reportsLast = ({ stage }: Pick<Reporting, "stage">) => stage === STAGE_IDS.at(-1);

// Whether this agent has finished the whole run.
export const endsRun = (agent: Reporting) => agent.finished && reportsLast(agent);

export const isFinished = ({ agents }: { agents: Reporting[] }) => agents.some(endsRun);
