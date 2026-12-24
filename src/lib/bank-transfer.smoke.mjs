import assert from "node:assert/strict";
import { matchesInvoiceDescription } from "./bank-transfer.js";

const number = "DV-2026-0123";
assert.equal(matchesInvoiceDescription(number, number), true);
assert.equal(matchesInvoiceDescription(`  ${number}  `, number), true);
for (const value of [undefined, null, 0, {}, [], "", "DV-2026-0124", "dv-2026-0123", `${number} hosting`, `payment ${number}`]) {
  assert.equal(matchesInvoiceDescription(value, number), false);
}
assert.equal(matchesInvoiceDescription("", ""), false);
console.log("✓ Bank transfer invoice description validation passed");
