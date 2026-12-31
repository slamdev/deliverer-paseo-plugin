import type { PluginPaseoApi, PluginSurfaceProps, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import {
  PaseoApiProvider,
  PluginClientStateProvider,
  type PluginClientStateSource,
  PluginRpcProvider,
} from "@getpaseo/plugin/client/host";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { type ComponentType, Profiler, type ReactNode, useState } from "react";
import { afterEach } from "vitest";
import { only } from "../only";
import { Subscriptions } from "./subscriptions";

type Answer = (method: string, input: unknown) => Promise<unknown>;

// The parts of Paseo's own client that the plugin's screens use. A call to any other fails the test.
interface Paseo {
  providers: Pick<PluginPaseoApi["providers"], "waitForReady">;
}

export const noPaseo: Paseo = {
  providers: { waitForReady: () => Promise.reject(new Error("This test gives no answer for Paseo's providers")) },
};

type Workspace = NonNullable<ReturnType<PluginClientStateSource["getWorkspace"]>>;

// The names of the workspaces that the app knows, by id. `useWorkspace` finds no other.
export const workspaceNames = new Map<string, string>();

const clientState = only<PluginClientStateSource>("client state", {
  subscribe: () => () => {},
  getWorkspace: (ref) => {
    const name = workspaceNames.get(typeof ref === "string" ? ref : ref.id);
    return name === undefined ? null : only<Workspace>("workspace", { name });
  },
});

afterEach(cleanup);
afterEach(() => workspaceNames.clear());

function rejectLooseText() {
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const { data, parentElement } = texts.currentNode as Text;
    // How react-native-web names the class of a <Text>, a nested <Text> and a <TextInput>.
    if (!parentElement?.matches('[class*="css-text"]')) {
      throw new Error(`Text outside <Text> crashes on a phone: "${data}"`);
    }
  }
}

// `server` plays the server's side of what the screen subscribes to. Without it, a subscription never hears a word.
export function renderInPaseo(ui: ReactNode, answer: Answer, paseo = noPaseo, server = new Subscriptions()) {
  const { subscribe, observeEvents } = server;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <PluginRpcProvider invoke={answer} subscribe={subscribe}>
        <PaseoApiProvider paseo={{ ...paseo, observeEvents } as PluginPaseoApi}>
          <PluginClientStateProvider source={clientState}>
            {/* Runs the check after every change of the page, not only the first. */}
            <Profiler id="loose-text" onRender={rejectLooseText}>
              {ui}
            </Profiler>
          </PluginClientStateProvider>
        </PaseoApiProvider>
      </PluginRpcProvider>
    </QueryClientProvider>,
  );
}

// Which message box the chat shows, with its placeholder. Undefined without one.
export function messageBox(): string | undefined {
  const box = screen.queryByLabelText(/message box$/);
  return box ? `${box.getAttribute("aria-label")}: ${box.getAttribute("placeholder")}` : undefined;
}

export const surfaceProps: PluginSurfaceProps = {
  theme: {
    colors: {
      surface0: "#101010",
      surface1: "#1a1a1a",
      surface2: "#262626",
      border: "#333333",
      foreground: "#fafafa",
      foregroundMuted: "#999999",
      accent: "#2050ff",
      accentForeground: "#ffffff",
      statusSuccess: "#22c55e",
      statusWarning: "#f59e0b",
      statusDanger: "#ef4444",
    },
  },
  host: { id: "host-1", label: "Test host" },
  layout: { compact: false, platform: "web" },
  navigation: { openAgent() {}, openWorkspace() {} },
};

export const panelProps: PluginWorkspacePanelProps = {
  ...surfaceProps,
  context: "workspace",
  workspaceId: "workspace-1",
  params: {},
  revision: 0,
  tab: { id: "tab-1", state: undefined, setModified() {}, setTitle() {}, setState() {} },
  openScreen() {},
};

interface OpenPanelProps extends Partial<PluginWorkspacePanelProps> {
  Component: ComponentType<PluginWorkspacePanelProps>;
  // What the tab remembers, for a test that opens it again.
  kept?: { state?: unknown };
}

// A panel in a tab that keeps its state, as Paseo's do.
export function OpenPanel({ Component, kept = {}, ...props }: OpenPanelProps) {
  const [state, show] = useState(kept.state);
  const setState = (next: unknown) => show((kept.state = next));
  return <Component {...panelProps} {...props} tab={{ ...panelProps.tab, state, setState }} />;
}
