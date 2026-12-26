import { expect, test } from "vitest";
import { clearTestRepo } from "../../dev/test-repo";

const REPO = "slamdev/deliverer-paseo-plugin-test";

interface Contents {
  issues: number[];
  openPrs: number[];
  branches: string[];
}

// Answers the gh commands that clearing needs, as gh 2.108 does, and refuses one that is not about the test repository.
function fakeGitHub(contents: Contents) {
  return (args: string[]): string => {
    const target = args[0] === "api" ? args.find((arg) => arg.startsWith("repos/")) : args[args.indexOf("--repo") + 1];
    if (target !== `github.com/${REPO}` && !target?.startsWith(`repos/${REPO}/`))
      throw new Error(`gh ${args.join(" ")}`);
    const lines = (values: (string | number)[]) => values.map((value) => `${value}\n`).join("");
    switch (args.slice(0, 2).join(" ")) {
      case "pr list":
        return lines(contents.openPrs);
      case "pr close":
        contents.openPrs = contents.openPrs.filter((number) => number !== Number(args[2]));
        return "";
      case "issue list":
        return lines(contents.issues);
      case "issue delete":
        contents.issues = contents.issues.filter((number) => number !== Number(args[2]));
        return "";
    }
    if (!args.includes("DELETE")) return lines(contents.branches.map((branch) => `refs/heads/${branch}`));
    const deleted = decodeURIComponent(target.slice(`repos/${REPO}/git/refs/heads/`.length));
    contents.branches = contents.branches.filter((branch) => branch !== deleted);
    return "";
  };
}

// A run left its spec, tickets, a draft and branches, one of them with characters that mean something in an address.
test("clears what a run left and keeps main", () => {
  const contents = { issues: [1, 2, 3], openPrs: [4], branches: ["main", "rooms", "research/ical#uid"] };
  expect(clearTestRepo(fakeGitHub(contents))).toEqual({ issues: 3, prs: 1, branches: 2 });
  expect(contents).toEqual({ issues: [], openPrs: [], branches: ["main"] });
});
