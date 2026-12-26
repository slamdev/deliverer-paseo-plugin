import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

const dir = { root: "", lent: "", real: "", home: "" };

beforeEach(() => {
  dir.root = mkdtempSync(path.join(tmpdir(), "github-login-"));
  for (const name of ["lent", "real", "home"] as const) {
    dir[name] = path.join(dir.root, name);
    mkdirSync(dir[name]);
  }
  symlinkSync(path.resolve("dev/github-login.ts"), path.join(dir.lent, "gh"));
});

afterEach(() => {
  rmSync(dir.root, { recursive: true, force: true });
});

function installGh(script: string): void {
  const file = path.join(dir.real, "gh");
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
}

function gh(...args: string[]) {
  const node = path.dirname(process.execPath);
  const env = { HOME: dir.home, PATH: [dir.lent, dir.real, node, "/usr/bin", "/bin"].join(":") };
  return spawnSync("gh", args, { env, encoding: "utf8" });
}

// Renewing uses up the refresh token, and an agent's command can be killed halfway, which would sign the human out.
test("lends the current access token without renewing the login", () => {
  installGh(`if [ "$*" = "auth token --hostname github.com --no-refresh" ]; then echo "token-of-$HOME"; exit; fi
echo "$*|$GH_TOKEN|$HOME"`);
  expect(gh("issue", "list").stdout).toBe(`issue list|token-of-${userInfo().homedir}|${dir.home}\n`);
  expect(readdirSync(dir.home)).toEqual([]);
});

// The human is signed out: gh does not run, and the reason is not gh's advice to log in, which would write a login here.
test("says where to log in when there is no login to lend", () => {
  installGh(`if [ "$1" = auth ]; then echo "no oauth token found" >&2; exit 1; fi; echo ran`);
  const { status, stdout, stderr } = gh("issue", "list");
  expect({ status, stdout, stderr }).toEqual({
    status: 1,
    stdout: "",
    stderr: "No GitHub login to lend. Log in with gh outside the throwaway\n",
  });
});
