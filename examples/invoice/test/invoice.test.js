import { test } from "node:test";
import assert from "node:assert/strict";
import { subtotal, total } from "../src/invoice.js";

const lines = [
  { quantity: 2, unitCents: 1250 },
  { quantity: 1, unitCents: 500 },
];

test("subtotal adds every line", () => {
  assert.equal(subtotal(lines), 3000);
});

test("total adds tax and rounds to the cent", () => {
  assert.equal(total(lines, { taxRate: 0.0825 }), 3248);
});

