import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
  .split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
assert.match(index, /"\/admin\/services\/:id\/revoke-complimentary", admin\.requireAdminActionReauth/, "yeniden doğrulama zorunlu");
assert.match(index, /SERVICE_COMPLIMENTARY_REVOKE/, "denetim kaydı");
