import { PluginRpcProvider } from "@getpaseo/plugin/client/host";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { Platform, View } from "react-native";
import { expect, it, vi } from "vitest";
import { GreetingScreen } from "../client/greeting";
import { screenProps } from "./screen-props";

it(`shows its text, takes a press and shows the faked reply on ${Platform.OS}`, async () => {
  const invoke = vi.fn(async () => ({ message: "Hello from a fake daemon" }));
  await render(
    <QueryClientProvider client={new QueryClient()}>
      <PluginRpcProvider invoke={invoke} subscribe={(() => {}) as never}>
        <GreetingScreen {...screenProps} layout={{ compact: true, platform: Platform.OS as "ios" | "android" }} />
      </PluginRpcProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByText("Ask the daemon for a greeting.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Create greeting" }));
  expect(await screen.findByText("Hello from a fake daemon")).toBeTruthy();
});

// Paseo's plugin rules forbid it because phones have no <div>; this test does not notice.
it("accepts an HTML element", async () => {
  await expect(render(<View><div /></View>)).resolves.toBeTruthy();
});

it("rejects bare text in a View, as a phone does", async () => {
  await expect(render(<View>bare</View>)).rejects.toThrow("must be rendered within a <Text>");
});
