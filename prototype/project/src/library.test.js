import assert from "node:assert/strict";
import { test } from "node:test";
import { createLibrary } from "./library.js";

const copies = [{ id: "c1", titleId: "emma" }];

test("a lent copy is not available to the next member", () => {
  const library = createLibrary({ copies });
  library.lend("emma", "ann");
  assert.throws(() => library.lend("emma", "bob"), /No copy available/);
});

test("a returned copy can be lent again", () => {
  const library = createLibrary({ copies });
  library.lend("emma", "ann");
  library.giveBack("c1");
  assert.equal(library.lend("emma", "bob").copyId, "c1");
});
