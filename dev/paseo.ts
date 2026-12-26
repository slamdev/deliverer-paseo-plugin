import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, isIPv4, type AddressInfo } from "node:net";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { bundleSkills } from "./bundle-skills.ts";

const IDLE_MS = 60 * 60_000;
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 10_000;
const KEEP = "_keep";
// Off from the start, because Paseo launches an enabled provider's program as soon as it runs.
const KNOWN_PROVIDERS = ["claude", "codex", "copilot", "opencode", "pi", "omp", "antigravity", "mistral-vibe", "muse"];

// Paseo's own configuration for each agent that `up --with` can switch on.
const AGENTS: Record<string, ProviderConfig> = {
  fake: {
    extends: "acp",
    label: "Fake agent",
    command: [process.execPath, path.join(import.meta.dirname, "fake-agent.ts")],
  },
  claude: {
    command: [process.execPath, path.join(import.meta.dirname, "claude-agent.ts")],
  },
};

const USAGE = `node dev/paseo.ts [--instance <name>] <command>

up [--with <agent>] … [--github]
                            start this worktree's Paseo with the plugin loaded, or reuse the running one;
                            --with switches an agent on: ${Object.keys(AGENTS).join(", ")};
                            --github lends it your GitHub login
reload                      load edits, and fail on build and load errors
restart [--resume]          restart Paseo itself and keep its data; --resume lets it continue the agents that this
                            cuts off, as its own setting does
logs                        show the plugin's output
browser <playwright-cli …>  drive this worktree's headless Chrome
cli <paseo …>               run any paseo command against this Paseo
share                       open it to the tailnet too, behind a new one-off password;
                            not with Claude or your GitHub login switched on
down                        stop it and delete everything it wrote

--instance <name>           a separate Paseo with its own state (default: "default")`;

interface Instance {
  url: string;
  keeper: number;
  tmpLink: string;
}

interface PaseoConfig {
  daemon: { listen: string; auth?: { password: string } };
  agents: { providers: Record<string, ProviderConfig>; resumeOnStartup?: boolean };
}

interface ProviderConfig {
  enabled?: boolean;
  extends?: string;
  label?: string;
  command?: string[];
}

interface PluginEntry {
  id: string;
  status: string;
  error?: string;
}

const worktree = path.resolve(import.meta.dirname, "..");

const argv = process.argv.slice(2);
const instanceName = argv[0] === "--instance" ? (argv.splice(0, 2)[1] ?? "") : "default";
if (!/^[a-z0-9-]+$/.test(instanceName)) fail("--instance takes a name of lowercase letters, digits and dashes");

const allStates = path.join(worktree, ".paseo-dev");
const stateFolder = path.join(allStates, instanceName);
const instanceFile = path.join(stateFolder, "instance.json");
const keeperLog = path.join(stateFolder, "keeper.log");
const paseoHome = path.join(stateFolder, "paseo");
const paseoConfig = path.join(paseoHome, "config.json");
const userHome = path.join(stateFolder, "home");
const tmp = path.join(stateFolder, "tmp");
const shots = path.join(stateFolder, "shots");
// Always on the PATH, so that a running Paseo gets the command when the GitHub login is switched on.
const lentCommands = path.join(stateFolder, "bin");
const lentGh = path.join(lentCommands, "gh");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function pluginId(): string {
  return (JSON.parse(readFileSync(path.join(worktree, "paseo-plugin.json"), "utf8")) as { id: string }).id;
}

function bin(name: string): string {
  return path.join(worktree, "node_modules/.bin", name);
}

// An allowlist, because agents run inside the live Paseo and inherit its PASEO_* variables.
function isolatedEnv(tmpLink: string): NodeJS.ProcessEnv {
  return {
    PATH: `${lentCommands}${path.delimiter}${process.env.PATH ?? ""}`,
    LANG: process.env.LANG ?? "C.UTF-8",
    HOME: userHome,
    TMPDIR: tmpLink,
    PASEO_HOME: paseoHome,
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// After a reboot the recorded PID can belong to anything, so its command line has to name this instance too.
function isKeeper(pid: number): boolean {
  if (!isAlive(pid)) return false;
  const command = spawnSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout;
  return command.includes(`${import.meta.filename} --instance ${instanceName} ${KEEP}`);
}

function readInstance(): Instance | undefined {
  return existsSync(instanceFile) ? (JSON.parse(readFileSync(instanceFile, "utf8")) as Instance) : undefined;
}

function runningInstance(): Instance | undefined {
  const instance = readInstance();
  return instance && isKeeper(instance.keeper) ? instance : undefined;
}

function requireRunning(): Instance {
  return runningInstance() ?? fail(`No Paseo runs here as "${instanceName}". Start it with: up`);
}

function paseo(instance: Instance, args: string[]) {
  return spawnSync(bin("paseo"), args, { env: isolatedEnv(instance.tmpLink), cwd: worktree, encoding: "utf8" });
}

function passThrough(instance: Instance, command: string, args: string[], cwd: string): number {
  return spawnSync(bin(command), args, { env: isolatedEnv(instance.tmpLink), cwd, stdio: "inherit" }).status ?? 1;
}

function freePort(host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, host, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function providersOff(ids: string[]) {
  return Object.fromEntries(ids.map((id) => [id, { enabled: false }]));
}

function writeConfigs(listen: string): void {
  writeJson(paseoConfig, {
    version: 1,
    daemon: { listen, relay: { enabled: false } },
    features: { webUi: { enabled: true }, dictation: { enabled: false }, voiceMode: { enabled: false } },
    pluginsEnabled: true,
    agents: { providers: providersOff(KNOWN_PROVIDERS) },
  });
  writeJson(path.join(userHome, ".playwright/cli.config.json"), {
    browser: {
      browserName: "chromium",
      // Chrome refuses to start its own sandbox as root.
      launchOptions: { channel: "chrome", chromiumSandbox: process.getuid?.() !== 0 },
      contextOptions: { viewport: { width: 1440, height: 900 } },
    },
    outputDir: shots,
  });
}

function startKeeper(tmpLink: string): number {
  const log = openSync(keeperLog, "a");
  const keeper = spawn(process.execPath, [import.meta.filename, "--instance", instanceName, KEEP], {
    env: isolatedEnv(tmpLink),
    cwd: "/",
    detached: true,
    stdio: ["ignore", log, log],
  });
  keeper.unref();
  return keeper.pid ?? fail("Could not start the keeper process");
}

async function waitUntil(condition: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) return false;
    await sleep(100);
  }
  return true;
}

function isHealthy(url: string): Promise<boolean> {
  return fetch(`${url}/api/health`).then(
    (response) => response.ok,
    () => false,
  );
}

async function start(): Promise<Instance> {
  await stopAndDelete();
  for (const dir of [paseoHome, userHome, tmp, shots]) mkdirSync(dir, { recursive: true });
  // A Unix socket path may hold about 104 bytes, which a worktree's own path can use up. Through this short link the
  // sockets, and all other temporary files, still end up in the state folder.
  const tmpLink = `/tmp/paseo-dev-${randomBytes(4).toString("hex")}`;
  symlinkSync(tmp, tmpLink);
  const listen = `127.0.0.1:${await freePort("127.0.0.1")}`;
  writeConfigs(listen);
  const instance = { url: `http://${listen}`, keeper: startKeeper(tmpLink), tmpLink };
  writeJson(instanceFile, instance);

  try {
    await waitUntil(async () => !isKeeper(instance.keeper) || (await isHealthy(instance.url)), START_TIMEOUT_MS);
    if (!(await isHealthy(instance.url))) throw new Error("Paseo did not start");
    disableNewProviders(instance);
  } catch (error) {
    console.error(readFileSync(keeperLog, "utf8"));
    await stopAndDelete();
    throw error;
  }
  return instance;
}

// A Paseo update can bring a provider that KNOWN_PROVIDERS does not name yet.
function disableNewProviders(instance: Instance): void {
  const listed = paseo(instance, ["provider", "ls", "--json"]);
  if (listed.status !== 0) throw new Error(`Could not list the agent providers: ${listed.stderr}`);
  const providers = JSON.parse(listed.stdout) as { provider: string; enabled: string }[];
  const enabled = providers.filter((entry) => entry.enabled !== "Disabled").map((entry) => entry.provider);
  if (enabled.length === 0) return;
  changeConfig(instance, (config) => {
    config.agents.providers = providersOff([...KNOWN_PROVIDERS, ...enabled]);
  });
}

function switchOn(instance: Instance, agents: string[]): void {
  if (agents.length === 0) return;
  changeConfig(instance, (config) => {
    for (const name of agents) config.agents.providers[name] = { ...AGENTS[name], enabled: true };
  });
}

function readConfig(): PaseoConfig {
  return JSON.parse(readFileSync(paseoConfig, "utf8")) as PaseoConfig;
}

function lendGitHubLogin(): void {
  if (existsSync(lentGh)) return;
  // Renews a login that is about to expire, which `dev/github-login.ts` never does.
  if (spawnSync("gh", ["auth", "token"], { stdio: ["ignore", "ignore", "inherit"] }).status !== 0) {
    fail("There is no GitHub login to lend");
  }
  writeFileSync(
    path.join(userHome, ".gitconfig"),
    `[user]
	name = Throwaway Paseo
	email = throwaway-paseo@example.invalid
[credential "https://github.com"]
	helper =
	helper = !gh auth git-credential
`,
  );
  mkdirSync(lentCommands, { recursive: true });
  symlinkSync(path.join(import.meta.dirname, "github-login.ts"), lentGh);
}

function lentLogins(): string[] {
  const logins = [];
  if (readConfig().agents.providers.claude?.enabled) logins.push("Claude");
  if (existsSync(lentGh)) logins.push("GitHub");
  return logins;
}

function changeConfig(instance: Instance, change: (config: PaseoConfig) => void): void {
  const config = readConfig();
  change(config);
  writeJson(paseoConfig, config);
  const reloaded = paseo(instance, ["daemon", "reload"]);
  if (reloaded.status !== 0) throw new Error(`Paseo did not take the changed config: ${reloaded.stderr}`);
}

async function restart(instance: Instance, resume: boolean): Promise<void> {
  // Before it stops, because it notes then which agents to continue.
  changeConfig(instance, ({ agents }) => {
    agents.resumeOnStartup = resume;
  });
  const { status, stderr } = paseo(instance, ["daemon", "restart"]);
  if (status !== 0) fail(`Paseo did not restart: ${stderr}`);
  if (!(await waitUntil(() => isHealthy(instance.url), START_TIMEOUT_MS))) fail("Paseo did not come back");
  printStatusAndSetExitCode(instance);
}

async function share(instance: Instance): Promise<void> {
  const logins = lentLogins();
  if (logins.length > 0) {
    fail(`Not shared: whoever is connected could use your ${logins.join(" and ")} login. Run down, then up without it`);
  }
  const ip = spawnSync("tailscale", ["ip", "-4"], { encoding: "utf8" }).stdout?.trim() ?? "";
  if (!isIPv4(ip)) fail("This machine has no tailnet address: `tailscale ip -4` gave none");

  // Only the hash is stored. The password exists in this process and in what it prints.
  const { hashDaemonPassword } = await import("@getpaseo/server");
  const password = randomBytes(16).toString("base64url");
  // Two reloads, because Paseo opens a new address before it takes a new password.
  changeConfig(instance, ({ daemon }) => {
    daemon.auth = { password: hashDaemonPassword(password) };
  });
  const { status } = await fetch(`${instance.url}/api/status`);
  if (status !== 401) fail(`Not shared: Paseo answered ${status} without the password`);

  const address = `${ip}:${await freePort(ip)}`;
  changeConfig(instance, ({ daemon }) => {
    daemon.listen = `${new URL(instance.url).host},${address}`;
  });
  if (!(await waitUntil(() => isHealthy(`http://${address}`), START_TIMEOUT_MS))) {
    fail(`Paseo does not answer on ${address}`);
  }
  console.log(`page     http://${address}`);
  console.log(`connect  tcp://${address}?password=${password}`);
}

async function stopAndDelete(): Promise<void> {
  const instance = readInstance();
  if (instance && isKeeper(instance.keeper)) {
    process.kill(instance.keeper, "SIGTERM");
    if (!(await waitUntil(() => !isAlive(instance.keeper), 2 * STOP_TIMEOUT_MS))) {
      fail(`The keeper process ${instance.keeper} does not stop; see ${keeperLog}`);
    }
  } else if (instance && existsSync(instance.tmpLink)) {
    // A killed keeper leaves its daemon running. Paseo finds it through its own PID file.
    paseo(instance, ["daemon", "stop"]);
    closeBrowser(isolatedEnv(instance.tmpLink));
    rmSync(instance.tmpLink, { force: true });
  }
  removeState();
}

function removeState(): void {
  rmSync(stateFolder, { recursive: true, force: true, maxRetries: 5 });
  removeIfEmpty(allStates);
}

function removeIfEmpty(folder: string): void {
  try {
    rmdirSync(folder);
  } catch {
    // It holds something else, or is gone already.
  }
}

// playwright-cli lists its sessions under HOME, so this closes only this instance's.
function closeBrowser(env: NodeJS.ProcessEnv): void {
  if (existsSync(bin("playwright-cli"))) spawnSync(bin("playwright-cli"), ["close-all"], { env, cwd: "/" });
}

// The daemon's parent. It outlives the agent's shell and stops the daemon once nobody can want it any more.
function keep(): void {
  const daemon = spawn(bin("paseo"), ["daemon", "run"], { cwd: stateFolder, detached: true, stdio: "inherit" });
  let stopping = false;
  const stop = (reason: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`keeper: stopping, ${reason}`);
    closeBrowser(process.env);
    daemon.kill("SIGTERM");
    setTimeout(() => {
      if (daemon.pid !== undefined) process.kill(-daemon.pid, "SIGKILL");
    }, STOP_TIMEOUT_MS);
  };
  daemon.on("exit", (code) => {
    console.log(`keeper: daemon exited with ${code}`);
    if (!stopping) closeBrowser(process.env);
    if (process.env.TMPDIR !== undefined) rmSync(process.env.TMPDIR, { force: true });
    void removeDeletedWorktree().then(() => process.exit());
  });
  process.on("SIGTERM", () => stop("asked to"));
  setInterval(() => {
    const lastCommand = statSync(instanceFile, { throwIfNoEntry: false })?.mtimeMs;
    if (lastCommand === undefined) stop("the worktree is gone");
    else if (Date.now() - lastCommand > IDLE_MS) stop("idle");
  }, 2_000);
}

// With the worktree, playwright-cli is gone too, so Chrome ends only when it misses its socket, about a second later.
// Until then it writes its profile again, into a worktree that no longer exists.
async function removeDeletedWorktree(): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!existsSync(instanceFile) && Date.now() < deadline) {
    removeState();
    removeIfEmpty(worktree);
    await sleep(500);
  }
}

function loadPlugin(instance: Instance, args: string[]): void {
  // Paseo runs the manifest's build step for an installation from Git only, not for a worktree.
  bundleSkills();
  const result = paseo(instance, ["plugin", ...args]);
  const plugin = printStatusAndSetExitCode(instance);
  if (result.status === 0) return;
  process.exitCode = 1;
  if (!plugin?.error) console.error(result.stderr || result.stdout);
}

function findPlugin(instance: Instance): PluginEntry | undefined {
  const listed = paseo(instance, ["plugin", "ls", "--json"]);
  if (listed.status !== 0) fail(`Could not list the plugins: ${listed.stderr}`);
  return (JSON.parse(listed.stdout) as PluginEntry[]).find(({ id }) => id === pluginId());
}

function printStatusAndSetExitCode(instance: Instance): PluginEntry | undefined {
  const plugin = findPlugin(instance);
  console.log(`url     ${instance.url}`);
  console.log(`plugin  ${pluginId()}: ${plugin?.status ?? "not installed"}`);
  console.log(`shots   ${shots}`);
  if (plugin?.error) console.error(plugin.error);
  if (plugin?.status !== "running") process.exitCode = 1;
  return plugin;
}

async function main(command: string | undefined, args: string[]): Promise<void> {
  if (command === KEEP) return keep();
  if (existsSync(instanceFile)) utimesSync(instanceFile, new Date(), new Date());
  switch (command) {
    case "up": {
      const { values } = parseArgs({
        args,
        options: {
          with: { type: "string", multiple: true, default: [] },
          github: { type: "boolean", default: false },
        },
      });
      const unknown = values.with.filter((name) => !Object.hasOwn(AGENTS, name));
      if (unknown.length > 0) fail(`No such agent: ${unknown.join(", ")}\n\n${USAGE}`);
      const instance = runningInstance() ?? (await start());
      if ((values.github || values.with.includes("claude")) && readConfig().daemon.auth) {
        fail("This Paseo is shared, and whoever is connected could use the login. Run down first");
      }
      if (values.github) lendGitHubLogin();
      switchOn(instance, values.with);
      if (!findPlugin(instance)) return loadPlugin(instance, ["install", worktree]);
      printStatusAndSetExitCode(instance);
      return;
    }
    case "reload":
      return loadPlugin(requireRunning(), ["reload", pluginId()]);
    case "restart": {
      const { values } = parseArgs({ args, options: { resume: { type: "boolean", default: false } } });
      return restart(requireRunning(), values.resume);
    }
    case "logs":
      process.exitCode = passThrough(requireRunning(), "paseo", ["plugin", "logs", pluginId()], process.cwd());
      return;
    case "browser":
      process.exitCode = passThrough(requireRunning(), "playwright-cli", args, shots);
      return;
    case "cli":
      process.exitCode = passThrough(requireRunning(), "paseo", args, process.cwd());
      return;
    case "share":
      return share(requireRunning());
    case "down":
      await stopAndDelete();
      console.log("Stopped and deleted");
      return;
    default:
      fail(USAGE);
  }
}

await main(argv[0], argv.slice(1));
