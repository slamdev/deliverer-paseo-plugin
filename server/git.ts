import { execCommand } from "@getpaseo/plugin/server";

// What Git prints, or `null` where it fails or takes too long.
export async function git(directory: string, ...args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execCommand("git", args, {
      cwd: directory,
      // Nobody could answer a question for a login.
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      timeout: 10_000,
    });
    return stdout.trim();
  } catch (error) {
    // Git itself or the folder is missing, which says nothing about the repository.
    if (error instanceof Error && "code" in error && typeof error.code === "string") throw error;
    return null;
  }
}
