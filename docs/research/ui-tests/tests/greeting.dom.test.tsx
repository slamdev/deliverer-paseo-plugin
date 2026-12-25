import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Pressable } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GreetingScreen } from "../client/greeting";
import contributeClient from "../index.client";
import contributeServer from "../index.server";
import { collectContributions, renderInPaseo, serveInProcess } from "./fake-paseo";
import { screenProps } from "./screen-props";

vi.mock("@getpaseo/plugin/client/ui", () => import("./paseo-ui-stand-ins"));

afterEach(cleanup);

const pressCreate = () => fireEvent.click(screen.getByRole("button", { name: "Create greeting" }));

describe("the generated greeting screen", () => {
  it("shows its text, takes a press and shows the faked reply", async () => {
    const invoke = vi.fn(async () => ({ message: "Hello from a fake daemon" }));
    renderInPaseo(<GreetingScreen {...screenProps} />, invoke);
    expect(screen.getByText("Ask the daemon for a greeting.")).toBeTruthy();

    pressCreate();

    expect(await screen.findByText("Hello from a fake daemon")).toBeTruthy();
    expect(screen.queryByText("Ask the daemon for a greeting.")).toBeNull();
    expect(invoke).toHaveBeenCalledExactlyOnceWith("greeting.create", { name: "Paseo" });
  });

  it("refuses a reply that breaks the contract, because useRpc is the real one", async () => {
    const invoke = vi.fn(async () => ({ text: "wrong shape" }));
    renderInPaseo(<GreetingScreen {...screenProps} />, invoke);
    pressCreate();
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 50));
    expect(screen.getByText("Ask the daemon for a greeting.")).toBeTruthy();
  });

  it("gets its reply from the plugin's own server entry", async () => {
    renderInPaseo(<GreetingScreen {...screenProps} />, serveInProcess(contributeServer));
    pressCreate();
    expect(await screen.findByText("Hello, Paseo!")).toBeTruthy();
  });

  it.each([
    { compact: true, padding: "16px" },
    { compact: false, padding: "24px" },
  ])("pads by $padding when compact is $compact", ({ compact, padding }) => {
    const { container } = renderInPaseo(
      <GreetingScreen {...screenProps} layout={{ compact, platform: "web" }} />,
      async () => null,
    );
    expect(getComputedStyle(container.firstElementChild!).paddingTop).toBe(padding);
  });
});

describe("a press", () => {
  it("does nothing on a disabled button", () => {
    const onPress = vi.fn();
    renderInPaseo(<Pressable accessibilityRole="button" disabled onPress={onPress} />, async () => null);
    fireEvent.click(screen.getByRole("button"));
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe("the client entry", () => {
  it("registers the screen, and a sidebar item that opens it", () => {
    const entries = collectContributions(contributeClient);
    expect(entries.map(({ kind, id }) => [kind, id])).toEqual([
      ["addScreen", "greeting"],
      ["addSidebarHeaderItem", "greeting"],
    ]);
    const Item = entries[1]!.Component as React.ComponentType<Record<string, unknown>>;
    const openScreen = vi.fn();
    renderInPaseo(<Item {...screenProps} currentScreen={null} openScreen={openScreen} />, async () => null);
    fireEvent.click(screen.getByRole("button"));
    expect(openScreen).toHaveBeenCalledWith({ screenId: "greeting" });
  });
});
