import type { PluginComposer } from "@getpaseo/plugin/client";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { loadClientPart } from "./client-part";
import { box, MessageBox } from "./message-box";
import { renderInPaseo } from "./render";

function showMessageBox(text = "", context: PluginComposer["context"] = "new-workspace") {
  const client = loadClientPart();
  const answer = vi.fn(async () => ({}));
  renderInPaseo(<MessageBox items={client.composerItems} context={context} text={text} />, answer);
  return { client, answer };
}

const press = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Deliver" })));

function expectCursorAtEnd() {
  expect(document.activeElement).toBe(box());
  expect([box().selectionStart, box().selectionEnd]).toEqual([box().value.length, box().value.length]);
}

test("puts the command into an empty message box", async () => {
  showMessageBox();
  await press();
  expect(box().value).toBe("/deliver ");
  expectCursorAtEnd();
});

test("puts the command in front of the typed text", async () => {
  showMessageBox("Visitors book a table\nand cancel it");
  await press();
  expect(box().value).toBe("/deliver Visitors book a table\nand cancel it");
  expectCursorAtEnd();
});

test("a second press leaves the text as it is", async () => {
  showMessageBox("Visitors book a table");
  await press();
  box().setSelectionRange(0, 0);
  await press();
  expect(box().value).toBe("/deliver Visitors book a table");
  expectCursorAtEnd();
});

// Otherwise the work would be typed right onto the command.
test.each([
  ["/deliver", "/deliver "],
  ["  /deliver", "  /deliver "],
  ["/deliver ", "/deliver "],
  ["/deliver\n", "/deliver\n"],
])("a command without work ends with white space, %j", async (typed, text) => {
  showMessageBox(typed);
  await press();
  expect(box().value).toBe(text);
  expectCursorAtEnd();
  await press();
  expect(box().value).toBe(text);
});

test("a command with work stays as it is", async () => {
  showMessageBox("/deliver Visitors book a table");
  await press();
  expect(box().value).toBe("/deliver Visitors book a table");
  expectCursorAtEnd();
});

test("a word that only begins like the command still gets it", async () => {
  showMessageBox("/delivery times are wrong");
  await press();
  expect(box().value).toBe("/deliver /delivery times are wrong");
});

test("sends nothing", async () => {
  const { client, answer } = showMessageBox("Visitors book a table");
  await press();
  expect(client.rpc).not.toHaveBeenCalled();
  expect(answer).not.toHaveBeenCalled();
  expect(client.open).not.toHaveBeenCalled();
});

test.each(["agent", "draft"] as const)("does not show in the message box of the kind %s", (context) => {
  showMessageBox("", context);
  expect(box()).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
});
