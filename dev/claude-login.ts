import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";

interface Login {
  claudeAiOauth?: { accessToken?: string; expiresAt?: number };
}

// Not from HOME, which in a throwaway Paseo is its own.
const file = path.join(userInfo().homedir, ".claude/.credentials.json");

/** The Claude login of the user who runs this, without its refresh token. It can have expired. */
export function readClaudeLogin(): { accessToken: string; expiresAt: number } {
  let login: Login["claudeAiOauth"];
  try {
    login = (JSON.parse(readFileSync(file, "utf8")) as Login).claudeAiOauth;
  } catch {
    // Without the original error, which can quote the file.
    throw new Error(`Cannot read a Claude login from ${file}`);
  }
  if (!login?.accessToken || !login.expiresAt) throw new Error(`No Claude login in ${file}`);
  return { accessToken: login.accessToken, expiresAt: login.expiresAt };
}
