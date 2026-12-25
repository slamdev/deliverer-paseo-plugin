import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { followPaseo } from "../../dev/sync-paseo";

// Versions as Paseo 0.18.2 published them, where the app's own manifest held ranges.
const paseo0182 = {
  packages: {
    "packages/app": { version: "0.18.2" },
    "node_modules/@tanstack/react-query": { version: "5.90.21" },
    "node_modules/react": { version: "19.2.3" },
    "node_modules/react-dom": { version: "19.2.3" },
    "node_modules/react-native": { version: "0.86.3" },
    "node_modules/react-native-web": { version: "0.21.2" },
    "node_modules/zod": { version: "4.4.3" },
  },
};

// A release sets the minimum version, with no upper limit, and every library to the version it ships.
test("follows a Paseo release", () => {
  expect(followPaseo("0.18.2", paseo0182)).toEqual({
    minimum: ">=0.18.2",
    libraries: {
      "@tanstack/react-query": "5.90.21",
      react: "19.2.3",
      "react-dom": "19.2.3",
      "react-native": "0.86.3",
      "react-native-web": "0.21.2",
      zod: "4.4.3",
    },
  });
});

// When Paseo's packages disagree on a library, the plugin runs against the app's copy.
test("takes the app's own copy of a library over the shared one", () => {
  const { libraries } = followPaseo("0.18.2", {
    packages: { ...paseo0182.packages, "packages/app/node_modules/zod": { version: "4.6.7" } },
  });
  expect(libraries.zod).toBe("4.6.7");
});

// Paseo drops a library: the sync stops instead of leaving the old version behind.
test("rejects a release that does not ship one of the libraries", () => {
  const { "node_modules/react-native-web": _, ...packages } = paseo0182.packages;
  expect(() => followPaseo("0.18.2", { packages })).toThrow("Paseo 0.18.2 does not ship react-native-web");
});

// Dependabot raising one of these by itself would take the plugin away from what Paseo ships.
test("Dependabot ignores every library that follows Paseo", () => {
  const [, ignoreList = ""] = readFileSync(".github/dependabot.yml", "utf8").split("ignore:");
  const ignored = Array.from(ignoreList.matchAll(/dependency-name: "?([^"\n]+)/g), ([, name]) => name);
  expect(ignored).toEqual(expect.arrayContaining(Object.keys(followPaseo("0.18.2", paseo0182).libraries)));
});

// GitHub makes an entry without a group ignore every package that a group for the same folder claims.
test("every Dependabot entry belongs to a group", () => {
  const [, ...entries] = readFileSync(".github/dependabot.yml", "utf8").split("- package-ecosystem:");
  expect(entries.filter((entry) => !entry.includes("multi-ecosystem-group:"))).toEqual([]);
});
