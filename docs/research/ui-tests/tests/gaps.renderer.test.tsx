import { expect, it } from "vitest";

it("cannot load the real react-native, which ships Flow source", async () => {
  await expect(import("react-native")).rejects.toThrow("Flow is not supported");
});
