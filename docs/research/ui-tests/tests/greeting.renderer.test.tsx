import { act, create } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import { GreetingScreen } from "../client/greeting";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PluginRpcProvider } from "@getpaseo/plugin/client/host";
import { Pressable } from "react-native";
import { screenProps } from "./screen-props";

vi.mock("react-native", () => ({
  Linking: {},
  Platform: { OS: "web" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("shows its text, takes a press and shows the faked reply", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const invoke = vi.fn(async () => ({ message: "Hello from a fake daemon" }));
  let root!: ReturnType<typeof create>;
  await act(async () => {
    root = create(
      <QueryClientProvider client={new QueryClient()}>
        <PluginRpcProvider invoke={invoke} subscribe={(() => {}) as never}>
          <GreetingScreen {...screenProps} />
        </PluginRpcProvider>
      </QueryClientProvider>,
    );
  });
  const texts = () => root.root.findAll((n) => (n.type as unknown) === "Text").map((n) => n.children.join(""));
  expect(texts()).toContain("Ask the daemon for a greeting.");
  await act(async () => {
    root.root.findByProps({ accessibilityLabel: "Create greeting" }).props.onPress();
    await new Promise((done) => setTimeout(done, 20));
  });
  expect(texts()).toContain("Hello from a fake daemon");
  expect(String(errors.mock.calls[0]?.[0])).toContain("react-test-renderer is deprecated");
});

// A string stand-in has no behaviour, so a disabled button still "works".
it("presses a disabled button", () => {
  const onPress = vi.fn();
  let root!: ReturnType<typeof create>;
  act(() => {
    root = create(<Pressable disabled onPress={onPress} />);
  });
  root.root.findByType("Pressable" as never).props.onPress();
  expect(onPress).toHaveBeenCalled();
});
