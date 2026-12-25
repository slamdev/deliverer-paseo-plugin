import { cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { GreetingScreen } from "../client/greeting";
import { renderInPaseo } from "./fake-paseo";
import { screenProps } from "./screen-props";

afterEach(cleanup);

it.each([
  { name: "phone", width: 390, height: 844, compact: true, padding: 16 },
  { name: "desktop", width: 1280, height: 800, compact: false, padding: 24 },
])("lays out, presses and answers at $name width", async ({ name, width, height, compact, padding }) => {
  await page.viewport(width, height);
  document.body.style.cssText = "margin:0;height:100vh;display:flex;flex-direction:column";
  const invoke = vi.fn(async () => ({ message: "Hello from a fake daemon" }));
  const { container } = renderInPaseo(
    <GreetingScreen {...screenProps} layout={{ compact, platform: "web" }} />,
    invoke,
  );
  container.style.cssText = "flex:1;display:flex;flex-direction:column";

  const button = page.getByRole("button", { name: "Create greeting" });
  const box = button.element().getBoundingClientRect();
  expect([box.left, box.width]).toEqual([padding, width - 2 * padding]);

  await button.click();
  await expect.element(page.getByText("Hello from a fake daemon")).toBeVisible();
  await page.screenshot({ path: `../screenshots/${name}.png` });
});
