// Imports only Node's own modules: right after Paseo is raised, `npm ci` can fail until this script has run.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const LIBRARIES = [
  "@tanstack/react-query",
  "react",
  "react-dom",
  "react-native",
  "react-native-web",
  "zod",
];

interface Lockfile {
  packages: Record<string, { version?: string }>;
}

export function followPaseo(version: string, lockfile: Lockfile) {
  const libraries: Record<string, string> = {};
  for (const name of LIBRARIES) {
    const shipped =
      lockfile.packages[`packages/app/node_modules/${name}`] ??
      lockfile.packages[`node_modules/${name}`];
    if (!shipped?.version)
      throw new Error(`Paseo ${version} does not ship ${name}`);
    libraries[name] = shipped.version;
  }
  return { minimum: `>=${version}`, libraries };
}

async function fetchLockfile(version: string) {
  // Paseo's lockfile, not its app's package.json, which has held ranges.
  const url = `https://raw.githubusercontent.com/getpaseo/paseo/v${version}/package-lock.json`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return (await response.json()) as Lockfile;
}

async function syncPaseo() {
  const { devDependencies } = JSON.parse(
    readFileSync("package.json", "utf8"),
  ) as {
    devDependencies: { "@getpaseo/plugin": string };
  };
  const version = devDependencies["@getpaseo/plugin"];
  const { minimum, libraries } = followPaseo(
    version,
    await fetchLockfile(version),
  );

  const specs = Object.entries(libraries).map(
    ([name, shipped]) => `${name}@${shipped}`,
  );
  // Runs in a workflow that may write to the repo, so no package's code is downloaded or run.
  execFileSync(
    "npm",
    [
      "install",
      "--package-lock-only",
      "--ignore-scripts",
      "--save-exact",
      ...specs,
    ],
    {
      stdio: "inherit",
    },
  );

  const manifest = JSON.parse(readFileSync("paseo-plugin.json", "utf8")) as {
    requirements: { paseo: string };
  };
  manifest.requirements.paseo = minimum;
  writeFileSync("paseo-plugin.json", `${JSON.stringify(manifest, null, 2)}\n`);

  console.log(
    `Paseo ${minimum}\n${specs.join("\n")}\nRun \`npm ci\` to install them.`,
  );
}

if (import.meta.main) await syncPaseo();
