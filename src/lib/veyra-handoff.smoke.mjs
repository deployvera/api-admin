import assert from "node:assert/strict";
import { loadVeyraConfig } from "./veyra-config.js";
import { HANDOFF_TTL_SECONDS, handoffUrl, issueHandoff, verifyHandoff } from "./veyra-handoff.js";

const KEY = "k".repeat(40);
const NOW = Date.parse("2026-11-23T12:00:00Z");

const { grant, expiresAt } = issueHandoff(KEY, { now: NOW });
assert.match(grant, /^v1\.\d{10}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
assert.equal(new Date(expiresAt).getTime(), NOW + HANDOFF_TTL_SECONDS * 1000);
assert.ok(verifyHandoff(KEY, grant, NOW + 1000), "geçerli");
assert.equal(verifyHandoff(KEY, grant, NOW + (HANDOFF_TTL_SECONDS + 1) * 1000), null, "süresi dolmuş");
assert.equal(verifyHandoff("z".repeat(40), grant, NOW), null, "başka anahtar");
const parts = grant.split(".");
assert.equal(verifyHandoff(KEY, [parts[0], String(Number(parts[1]) + 3600), parts[2], parts[3]].join("."), NOW), null, "süre uzatılamaz");
assert.equal(verifyHandoff(KEY, `${parts[0]}.${parts[1]}.${parts[2]}.${"A".repeat(43)}`, NOW), null);
assert.equal(verifyHandoff(KEY, "", NOW), null);
assert.notEqual(issueHandoff(KEY, { now: NOW }).grant, grant, "her seferinde farklı nonce");
// Servis anahtarının kendisi bu alanda geçmez (alan ayrımlı anahtar).
assert.ok(!grant.includes(KEY));

const config = loadVeyraConfig({
  VEYRA_ENABLED: "true", VEYRA_URL: "https://veyra.deployvera.com/", VEYRA_SERVICE_KEY: KEY, VEYRA_USER_REF_SECRET: "u".repeat(40),
});
assert.equal(config.publicOrigin, "https://veyra.deployvera.com");
assert.equal(handoffUrl(config, grant), `https://veyra.deployvera.com/handoff?g=${encodeURIComponent(grant)}`);

console.log("veyra-handoff smoke: signed, short-lived, domain-separated handoff grant verified");
