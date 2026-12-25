import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { GreetingScreen } from "../client/greeting";
import { screenProps } from "./screen-props";

const callServer = vi.hoisted(() => vi.fn(async () => ({ message: "Hello from a mock" })));
vi.mock("@getpaseo/plugin/client", async (original) => ({ ...(await original<object>()), useRpc: () => callServer }));

it("needs no private Paseo entry when useRpc itself is mocked", async () => {
  render(<QueryClientProvider client={new QueryClient()}><GreetingScreen {...screenProps} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Create greeting" }));
  expect(await screen.findByText("Hello from a mock")).toBeTruthy();
});
