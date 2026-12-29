/** The options of a `claude` that answers one prompt with no tools and nothing of its user but the login. */
export const NOTHING_ELSE = [
  "--tools",
  "",
  "--strict-mcp-config",
  "--setting-sources",
  "",
  "--no-session-persistence",
] as const;

/** Its environment. An agent's own login can be set in the rest of this one, and is never renewed. */
export const bareEnv = (home: string) => ({ PATH: process.env.PATH, LANG: process.env.LANG, HOME: home });
