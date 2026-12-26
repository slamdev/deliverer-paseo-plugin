// PROTOTYPE, throwaway: the made-up runs and what their fake agents say.
import type { Route } from "../shared/prototype-run";
import { SKILL, TEXT } from "./prototype-skills";

export interface DemoAgent {
  name: string;
  type?: string;
  result?: string;
  error?: string;
  script: string[];
  children?: DemoAgent[];
  // Works in a hidden workspace of its own, as implementers do.
  apart?: boolean;
}
interface Demo {
  title: string;
  route: Route;
  work: string;
  stopped?: boolean;
  background?: boolean;
  bare?: boolean;
  stages: { agents: DemoAgent[]; done?: boolean; waiting?: { name: string; type: string }[] }[];
}

export const skillText = (stage: string) => TEXT[SKILL[stage] ?? ""] ?? "You are an implementer. Work on one ticket.";

const round1 = [
  {
    title: "Where the export runs",
    body:
      "Someone presses **Export** on the orders list. Does the server build the file while they wait, or later in the background?\n\n" +
      "I measured the largest shop in the test data: 48,000 orders take 70 seconds, and the web server cuts a request off after 30. " +
      "Shops under about 15,000 orders fit in the 30 seconds.",
    options: [
      {
        label: "In the background, with a mail when it is ready",
        detail: "Works for every shop. The person leaves the page and comes back.",
      },
      { label: "While they wait", detail: "Simplest, but fails for the largest shops." },
      {
        label: "While they wait if small, else in the background",
        detail: "Fast for most shops, but two ways to build and test.",
      },
    ],
    recommended: "In the background, with a mail when it is ready",
    why: "It is the only one that works for every shop, and there is a job queue already.",
  },
  {
    title: "How long a file is kept",
    body: "A finished export holds names and addresses. After how many days is it deleted?",
    options: [{ label: "1 day" }, { label: "7 days" }, { label: "30 days" }],
    recommended: "7 days",
    why: "Long enough for a holiday week, short for personal data.",
  },
  {
    title: "What one row is",
    body:
      "An order can hold several products, and a CSV has only rows. Which of these is a row?\n\n" +
      "| | One row per order | One row per product |\n|---|---|---|\n| Rows for 100 orders | 100 | about 260 |\n" +
      "| Sum of the *total* column | right | counts an order several times |\n| Which products were sold | only as text in one cell | can be filtered and counted |\n" +
      "| Matches the old monthly report | yes | no |\n\n" +
      "Two groups pull in different directions. **Accounting** adds up the *total* column and compares it with the bank. With one row per product, " +
      "that sum is wrong unless they know to remove the repeats first. **Purchasing** wants to know how many of each product were sold, " +
      "which one row per order cannot answer without splitting text.\n\n" +
      "The request itself came from accounting. Purchasing is mentioned once, in a comment from last spring, and has a stock report by now. " +
      "A second file for products can be added later without changing the first one. The reverse is harder, because people build spreadsheets on the columns they get.\n\n" +
      "```\norder;date;customer;total;products\n1001;2026-03-02;A. Sample;84.50;2x Mug, 1x Tray\n```",
    options: [
      { label: "One row per order", detail: "Totals add up. Products are text in one cell." },
      { label: "One row per product", detail: "Products can be counted. Totals repeat." },
      { label: "Two files", detail: "Both, in one zip. More to build, and to explain." },
    ],
    recommended: "One row per order",
    why: "Accounting asked for it, and a second file can follow later.",
  },
  {
    title: "Who may export",
    body: "Which roles get the button? Several can be chosen.",
    options: [{ label: "Owner" }, { label: "Accounting" }, { label: "Support" }, { label: "Warehouse" }],
    multiple: true,
    recommended: "Owner",
    why: "Files with addresses should start with few people.",
  },
  {
    title: "What the mail says",
    body: "The mail goes to the person who asked for the export. Is there a wording you want, or do I write a short neutral one with the link and the day the file is deleted?",
    recommended: "Write a short neutral one",
  },
];

const round2 = [
  {
    title: "What a failed export does",
    body: "The job can fail halfway. Does the person get a mail about it, or does the list just show *failed*?",
    options: [{ label: "Mail and list" }, { label: "Only the list" }],
    recommended: "Mail and list",
    why: "They left the page and are waiting for a mail.",
  },
];

const ask = (questions: unknown[]) => `deliverer_ask ${JSON.stringify({ questions })}`;
const report = (result: string) => `deliverer_report ${JSON.stringify({ result })}`;
const forge = "https://github.com/example/shop";
const LONG = "sleep 86400";

const refine = [
  "say I read the orders page, the job queue and the old monthly report. Most of the export is settled by what is there. Five decisions are yours, and they do not depend on each other.",
  ask(round1),
  "say Five questions wait for you.",
  "---",
  "say Thanks. That settles where it runs, what is in it and who gets it. One thing follows from it.",
  ask(round2),
  "say One more question.",
  "---",
  "say That was the last open decision. I publish the briefing.",
  "sleep 2",
  report(`${forge}/issues/12`),
  "say The briefing is published. You can still ask me about it here.",
];

const quiz = [
  "say I split the spec into four tickets, each usable on its own.",
  ask([
    {
      title: "The breakdown",
      body: "1. **Export job** writes the CSV\n2. **Button and roles**, needs 1\n3. **Mail**, needs 1\n4. **Deleting old files**, needs 1\n\nIs this the right split?",
      options: [{ label: "Yes, publish them" }, { label: "Merge 3 and 4" }],
      recommended: "Yes, publish them",
      why: "Two to four can be built at the same time.",
    },
  ]),
  "say One question before I publish them.",
  "---",
  "sleep 2",
  report(`${forge}/issues/13`),
  "say The tickets are published.",
];

// What each stage does in a run started with /deliver.
export function stageScript(stage: string): string[] {
  if (stage === "Refine" || stage === "Chart") return refine;
  if (stage === "Tickets") return quiz;
  const [text, result] = {
    Spec: ["I turn the briefing into a spec.", "issues/13"],
    Implement: ["I work through the tickets.", "pull/18"],
    PR: ["I write the description and mark the pull request ready.", "pull/18"],
  }[stage] ?? [stage, "issues/12"];
  return [`say ${text}`, "sleep 8", report(`${forge}/${result}`), "say Done."];
}

const done = (name: string, result: string): DemoAgent => ({
  name,
  result: `${forge}/${result}`,
  script: [`say ${name} is done. The result is ${forge}/${result}.`],
});
const busy = (name: string, text: string, type?: string): DemoAgent => ({
  name,
  ...(type && { type }),
  script: [`say ${text}`, LONG],
});

export const demoRuns: Demo[] = [
  {
    title: "Export orders as CSV",
    route: "simple",
    work: "Accounting wants to export the orders list as CSV.",
    stages: [{ agents: [{ name: "Refine", script: refine }] }],
  },
  {
    title: "Loyalty points",
    route: "complex",
    work: "Customers collect points with every order and pay with them. Nobody knows yet how points and refunds go together.",
    stages: [
      { agents: [done("Chart", "issues/30")], done: true },
      {
        agents: [
          { ...done("What the payment provider allows", "issues/31"), type: "research" },
          {
            name: "What a point is worth",
            type: "grilling",
            script: [
              "say I read the map and the ticket. Two decisions belong together.",
              ask([
                {
                  title: "Value of a point",
                  body: "Is a point a fixed amount of money, or does its value change with campaigns?",
                  options: [{ label: "Fixed: 1 point = 1 cent" }, { label: "Changes with campaigns" }],
                  recommended: "Fixed: 1 point = 1 cent",
                  why: "Refunds and bookkeeping stay simple.",
                },
                {
                  title: "Do points expire",
                  body: "Open points are a debt in the books. After how long do they expire?",
                  options: [{ label: "Never" }, { label: "After 2 years" }, { label: "After 1 year" }],
                  recommended: "After 2 years",
                },
              ]),
              "say Two questions about the value of a point.",
              "---",
              "say Clear. I close the ticket.",
              LONG,
            ],
          },
          {
            name: "How the points page looks",
            type: "prototype",
            script: [
              "say I built three versions of the points page. Open them at http://localhost:4310 and tell me which one you want, or which parts of each.",
            ],
          },
          busy("How other shops handle refunds", "I read the terms of five shops with a points programme.", "research"),
          busy("Which reports finance needs", "I go through the monthly reports in the repository.", "research"),
        ],
        waiting: [
          { name: "Refund of a partly paid order", type: "grilling" },
          { name: "Who may correct points by hand", type: "grilling" },
        ],
      },
    ],
  },
  {
    title: "Address book import",
    route: "simple",
    work: "Import customers from an address book file.",
    stages: [
      { agents: [done("Refine", "issues/40")], done: true },
      { agents: [done("Spec", "issues/41")], done: true },
      { agents: [done("Tickets", "issues/41")], done: true },
      {
        agents: [
          {
            name: "Implement",
            script: [
              "say Eight tickets, three of them can start now. I started an implementer for each and wait for them.",
            ],
            children: [
              { name: "Explore the customer model", script: ["say Customers have one address today."] },
              { name: "01 Read the file", script: ["say Merged."] },
              { name: "02 Several addresses", script: ["say Merged."] },
              { name: "03 Find duplicates", script: ["say Merged."] },
              busy("04 Preview before import", "I write the first test."),
              { ...busy("05 Import job", "The job runs, the error list is next."), apart: true },
              busy("06 Undo an import", "I look at how orders are undone."),
              busy("Review: 03 Find duplicates", "I compare the change with its ticket."),
            ],
          },
        ],
      },
    ],
  },
  {
    title: "Faster stock report",
    route: "simple",
    work: "The stock report takes a minute to open.",
    stages: [
      { agents: [done("Refine", "issues/50")], done: true },
      { agents: [done("Spec", "issues/51")], done: true },
      {
        agents: [
          {
            name: "Tickets",
            error: "You have reached your usage limit. It resets at 15:00.",
            script: ["say I read the spec."],
          },
        ],
      },
    ],
  },
  {
    title: "Gift wrapping",
    route: "simple",
    work: "Offer gift wrapping at checkout.",
    stages: ["Refine", "Spec", "Tickets", "Implement", "PR"].map((name, i) => ({
      agents: [done(name, i > 2 ? "pull/64" : "issues/61")],
      done: true,
    })),
  },
  {
    title: "Winter sale banner",
    route: "simple",
    work: "A banner for the winter sale.",
    stopped: true,
    stages: [
      { agents: [done("Refine", "issues/70")], done: true },
      { agents: [{ name: "Spec", script: ["say I read the briefing."] }] },
    ],
  },
  {
    // To compare: stage agents that Paseo treats as ordinary agents, with their prompts as Paseo shows them.
    title: "Compare: ordinary agents",
    route: "simple",
    work: "Export the customer list.",
    background: false,
    bare: true,
    stages: [
      { agents: [done("Refine", "issues/80")], done: true },
      { agents: [done("Spec", "issues/81")], done: true },
      { agents: [{ name: "Tickets", script: quiz }] },
    ],
  },
];
