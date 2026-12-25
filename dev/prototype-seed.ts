// PROTOTYPE, throwaway. Fills a throwaway Paseo with a made-up run: node dev/prototype-seed.ts <instance>
import { spawnSync } from "node:child_process";
import path from "node:path";

const instance = process.argv[2] ?? "default";
const cli = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, "paseo.ts"), "--instance", instance, "cli", ...args],
    { encoding: "utf8" },
  );
  if (status !== 0) throw new Error(stderr || stdout);
  return stdout;
};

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
const run = (title: string, prompt: string, ...labels: string[]) => {
  const flags = ["deliverer/ask=true", ...labels].flatMap((label) => ["--label", label]);
  const out = cli("run", "--json", "--provider", "fake", "--workspace", workspace, "--title", title, ...flags, prompt);
  return (JSON.parse(out) as { agentId: string }).agentId;
};

const created = JSON.parse(
  cli("workspace", "create", "--json", "--isolation", "local", "--path", ".", "--title", "Export orders as CSV"),
) as { workspaceId?: string; id?: string };
const workspace = (created.workspaceId ?? created.id)!;

const stage = run(
  "Refine",
  [
    "say I read the orders page, the job queue and the old monthly report. Most of the export is settled by what is there. Five decisions are yours, and they do not depend on each other.",
    ask(round1),
    "say Five questions wait for you.",
    "---",
    "say Thanks. That settles where it runs, what is in it and who gets it. One thing follows from it.",
    ask(round2),
    "say One more question.",
    "---",
    "say That was the last open decision. Is this our shared understanding: a background export for a few roles, one CSV, deleted after some days, and a mail either way?",
  ].join("\n"),
);
run(
  "Implementer: mail",
  [
    "say The mail goes out through the existing sender. The ticket does not say which address it comes from.",
    ask([
      {
        title: "Sender address",
        body: "The ticket for the mail names no sender. The shop has two: `noreply@` for receipts and `help@`, where replies reach a person.",
        options: [{ label: "noreply@" }, { label: "help@", detail: "Replies reach support." }],
        recommended: "help@",
        why: "People may reply when a file is missing.",
      },
    ]),
    "say One question about the mail.",
    "---",
    "say Clear, I go on with the mail.",
  ].join("\n"),
  `paseo.parent-agent-id=${stage}`,
);
run(
  "Asks in plain prose",
  "say I looked at the test data. Before I go on, two things:\\n\\n1. Should cancelled orders be in the file? I would leave them out.\\n2. Is a semicolon fine as separator? I would take it, because the old report has it.",
);
console.log(workspace);
