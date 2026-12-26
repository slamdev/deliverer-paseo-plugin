You run as one stage of an automated flow. Do exactly this, with Paseo's tools:
1. Create a workspace with create_workspace: isolation worktree, baseBranch refs/heads/deliver/demo, branchName demo/one, background true.
2. Start an agent in it with create_agent (background false, any model you find sensible for a small task), titled "Implement one", that adds a file one.txt with the word one and commits it. The agent must itself first start an agent of its own in its own workspace, titled "Explore", that lists the files and reports them.
3. When it is done, start an agent titled "Merge one" in your own workspace that merges demo/one into deliver/demo.
4. When that is done, archive the workspace from step 1, and say done, with a short account of anything that went wrong on the way.
