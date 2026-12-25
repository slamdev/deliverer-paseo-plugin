import { cleanup, render } from "@testing-library/react";
import { openExternalUrl, useSettings } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { View } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { GreetingScreen } from "../client/greeting";
import { screenProps } from "./screen-props";

const errors = vi.spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  cleanup();
  errors.mockClear();
});

it("has no Paseo UI component", () => {
  expect(SidebarRow).toBeUndefined();
  expect(() => render(<SidebarRow onPress={() => {}} />)).toThrow("Element type is invalid");
});

it("has no useSettings and no openExternalUrl", () => {
  expect([useSettings, openExternalUrl]).toEqual([undefined, undefined]);
});

it("throws from useRpc without Paseo's provider", () => {
  expect(() => render(<GreetingScreen {...screenProps} />)).toThrow();
});

// Paseo's plugin rules forbid it because phones have no <div>; this test does not notice.
it("accepts an HTML element", () => {
  expect(render(<View><div>web only</div></View>).getByText("web only")).toBeTruthy();
  expect(errors).not.toHaveBeenCalled();
});

// React Native itself throws here.
it("accepts bare text in a View, with a console error only", () => {
  expect(render(<View>bare</View>).getByText("bare")).toBeTruthy();
  expect(errors).toHaveBeenCalledWith(expect.stringContaining("A text node cannot be a child of a <View>"));
});
