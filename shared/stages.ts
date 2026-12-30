// The phases with their stages, both in the order of a run. One without a map skips Work the map, one without a reviewer
// that is on skips Review, and one without a forge has no Ship.
export const PHASES = {
  Plan: {
    refine: "Refine",
    workTheMap: "Work the map",
    spec: "Spec",
    trim: "Trim",
    tickets: "Tickets",
  },
  Build: {
    implement: "Implement",
    settle: "Settle",
    review: "Review",
    pr: "PR",
  },
  Ship: {
    merge: "Merge",
  },
} as const;

export const STAGE_NAMES = { ...PHASES.Plan, ...PHASES.Build, ...PHASES.Ship };

export type StageId = keyof typeof STAGE_NAMES;

export const STAGE_IDS = Object.keys(STAGE_NAMES) as [StageId, ...StageId[]];

interface Reporting {
  stage: StageId;
  // Whether it has reported and that turn has ended.
  finished: boolean;
  report?: { branch?: string | undefined } | undefined;
}

// Whether no stage follows what this agent has reported. Merge needs a PR, so without a forge the run ends at PR.
export const reportsLast = ({ stage, report }: Omit<Reporting, "finished">) =>
  stage === "merge" || (stage === "pr" && report?.branch !== undefined);

// Whether this agent has finished the whole run.
export const endsRun = (agent: Reporting) => agent.finished && reportsLast(agent);

export const isFinished = ({ agents }: { agents: Reporting[] }) => agents.some(endsRun);
