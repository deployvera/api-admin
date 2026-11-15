import assert from "node:assert/strict";
import { clampListLimit } from "./list-limit.js";

assert.equal(clampListLimit(undefined), 100);
assert.equal(clampListLimit("abc"), 100);
assert.equal(clampListLimit("0"), 100);
assert.equal(clampListLimit("25"), 25);
assert.equal(clampListLimit("5000"), 200);
assert.equal(clampListLimit("-7"), 1);
console.log("list-limit smoke: ok");
