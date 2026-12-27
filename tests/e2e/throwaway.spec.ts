import { expect, runFakeAgent, test, writeScript } from "./test";

// npm, Git and Node look in the parent folders, and an agent's command must not reach the plugin's worktree that way.
test("a throwaway's temporary and home folders are part of no project", async ({ workspace }) => {
  const look = `echo "folder $(pwd -P)"
echo "npm $(npm prefix)"
echo "git $(git rev-parse --show-toplevel 2>/dev/null || echo none)"
echo "node $(node -p 'require.resolve("zod")' 2>/dev/null || echo none)"`;
  writeScript(workspace, [
    { prompt: "Look in a temporary folder", steps: [{ shell: `cd "$(mktemp -d)"\n${look}` }] },
    { prompt: "Look in the home folder", steps: [{ shell: `cd\n${look}` }] },
  ]);

  for (const prompt of ["Look in a temporary folder", "Look in the home folder"]) {
    const said = await runFakeAgent(workspace, prompt);
    const [, folder] = /^folder (.+)$/m.exec(said) ?? [];
    expect(said.trim()).toBe(`folder ${folder}\nnpm ${folder}\ngit none\nnode none`);
  }
});
