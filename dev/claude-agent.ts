// Starts Claude Code in a throwaway Paseo with the login of the user who runs it, and leaves that login as it is.
import { readClaudeLogin } from "./claude-login.ts";

function readAccessToken(): string {
  const { accessToken, expiresAt } = readClaudeLogin();
  if (expiresAt < Date.now()) {
    throw new Error("The Claude login needs renewing. Any prompt to Claude Code outside the throwaway does that");
  }
  return accessToken;
}

// Paseo always passes this flag, which makes Bypass mode available, and Claude Code then refuses to start as root.
const args = process.argv.slice(2).filter((arg) => arg !== "--allow-dangerously-skip-permissions");

function startClaude(accessToken: string): void {
  try {
    process.execve?.("/usr/bin/env", ["env", "claude", ...args], {
      ...process.env,
      // Only the access token. The refresh token works once, so using it here would sign out Claude everywhere else.
      CLAUDE_CODE_OAUTH_TOKEN: accessToken,
      // These four would otherwise reach past the throwaway's home folder: the user's own instructions, found in a
      // folder above the worktree, their claude.ai connectors, a shared folder in /tmp, and a download of Claude Code
      // itself.
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
      ENABLE_CLAUDEAI_MCP_SERVERS: "false",
      CLAUDE_CODE_TMPDIR: process.env.TMPDIR,
      DISABLE_AUTOUPDATER: "1",
    });
  } catch {
    // Without the original error, which can quote the environment, access token included.
    throw new Error("Cannot start Claude Code");
  }
}

try {
  startClaude(readAccessToken());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
