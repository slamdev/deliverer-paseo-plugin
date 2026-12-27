import { execFileSync } from "node:child_process";
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { findChange, noteWorktree } from "../../dev/whole-run/look-at-files.ts";

let folder: string;

const git = (...args: string[]) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" }).trim();
const write = (name: string, text: string) => writeFileSync(path.join(folder, name), text);

function commitAll(): void {
  git("add", ".");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--quiet", "--message", "Work");
}

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "look-at-files-"));
  git("init", "--quiet");
  write("package.json", "{}");
  write("notes.md", "Notes");
  commitAll();
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

async function changeDuring(run: () => void): Promise<string | undefined> {
  const before = await noteWorktree(folder);
  run();
  return findChange(folder, before);
}

// Work that was not committed yet when the run started is no change.
test("a worktree that a run left alone has no change", async () => {
  write("notes.md", "More notes");
  write("draft.md", "A draft");
  expect(await changeDuring(() => {})).toBeUndefined();
});

// What `npm install` does to it.
test("changed and new files are named", async () => {
  const change = await changeDuring(() => {
    write("package.json", '{ "dependencies": {} }');
    write("package-lock.json", "{}");
  });
  expect(change).toBe("package-lock.json, package.json");
});

// Git's status says the same before and after.
test("a file that was uncommitted before and changed again is named", async () => {
  write("package.json", '{ "name": "plugin" }');
  write("notes.md", "More notes");
  expect(await changeDuring(() => appendFileSync(path.join(folder, "package.json"), "\n"))).toBe("package.json");
});

// The changes of a run can be undone or deleted too.
test("a file that is no longer uncommitted is named", async () => {
  write("draft.md", "A draft");
  write("notes.md", "More notes");
  const change = await changeDuring(() => {
    rmSync(path.join(folder, "draft.md"));
    git("checkout", "--quiet", "notes.md");
  });
  expect(change).toBe("draft.md, notes.md");
});

test("a new commit is named with its files", async () => {
  const change = await changeDuring(() => {
    write("package.json", '{ "dependencies": {} }');
    commitAll();
  });
  expect(change).toBe(`package.json. It is now at commit ${git("rev-parse", "HEAD")}`);
});

test("a new commit without files is named", async () => {
  const change = await changeDuring(() =>
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--quiet",
      "--allow-empty",
      "-m",
      "None",
    ),
  );
  expect(change).toBe(`no file. It is now at commit ${git("rev-parse", "HEAD")}`);
});
