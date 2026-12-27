import { REPO } from "../../dev/test-repo";

export interface Contents {
  issues: { number: number; createdAt?: string; subIssues?: string[] }[];
  openPrs: { number: number; branch: string }[];
  branches: string[];
}

const address = (kind: "issues" | "pull", number: number) => `https://github.com/${REPO}/${kind}/${number}`;

// Answers the gh commands that clearing needs, as gh 2.108 does, and refuses one that is not about the test repository.
export function madeUpGitHub(contents: Contents) {
  return (args: string[]): string => {
    const after = (option: string) => args[args.indexOf(option) + 1];
    const target = args[0] === "api" ? args.find((arg) => arg.startsWith("repos/")) : after("--repo");
    if (target !== `github.com/${REPO}` && !target?.startsWith(`repos/${REPO}/`))
      throw new Error(`gh ${args.join(" ")}`);
    const lines = (values: (string | number)[]) => values.map((value) => `${value}\n`).join("");
    const number = Number(args[2]);
    const findIssue = (wanted: number) => {
      const issue = contents.issues.find((one) => one.number === wanted);
      if (!issue) throw new Error(`Could not resolve to an issue or pull request with the number of ${wanted}.`);
      return issue;
    };
    switch (args.slice(0, 2).join(" ")) {
      case "pr list":
        return args.includes("--head")
          ? lines(
              contents.openPrs.filter((pr) => pr.branch === after("--head")).map((pr) => address("pull", pr.number)),
            )
          : lines(contents.openPrs.map((pr) => pr.number));
      case "pr close":
        contents.openPrs = contents.openPrs.filter((pr) => pr.number !== number);
        return "";
      case "issue list":
        return lines(contents.issues.map((issue) => issue.number));
      case "issue view":
        return JSON.stringify({ createdAt: findIssue(number).createdAt, body: `The text of ${number}` });
      case "issue delete":
        findIssue(number);
        contents.issues = contents.issues.filter((issue) => issue.number !== number);
        return "";
    }
    const [, parent] = /\/issues\/(\d+)\/sub_issues$/.exec(target) ?? [];
    if (parent) return lines(findIssue(Number(parent)).subIssues ?? []);
    if (!args.includes("DELETE")) return lines(contents.branches.map((branch) => `refs/heads/${branch}`));
    const deleted = decodeURIComponent(target.slice(`repos/${REPO}/git/refs/heads/`.length));
    contents.branches = contents.branches.filter((branch) => branch !== deleted);
    return "";
  };
}
