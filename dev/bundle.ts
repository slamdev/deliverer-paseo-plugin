// The build step of an installation from Git, so all that `bundle-skills.ts` says of its imports holds here too. A file of
// its own, because `import.meta.main` isn't true in Node 23.6 to 24.2, which Paseo supports: the step would end with
// success and write nothing.
import { bundleAgentTexts } from "./bundle-agent-texts.ts";
import { bundleSkills } from "./bundle-skills.ts";

bundleSkills();
bundleAgentTexts();
