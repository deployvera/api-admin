import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { revokeAllAgentCredentials } from "./agent-credentials-revocation.js";
import { agentAccessGrantedTemplate } from "./mailer.js";

// Davranış: tek işlemde hem kişisel anahtarlar hem OAuth bağlantıları iptal edilir.
const calls = [];
const fakeWithUser = async (userId, fn) => {
  calls.push(["withUser", userId]);
  const tx = (strings, ...values) => {
    const text = strings.join("?");
    calls.push([text.includes("personal_access_tokens") ? "pat" : text.includes("oauth_grants") ? "grant" : "other", values[0]]);
    return Promise.resolve(text.includes("personal_access_tokens") ? [{ id: 1 }, { id: 2 }] : [{ id: 9 }]);
  };
  return fn(tx);
};
assert.deepEqual(await revokeAllAgentCredentials("u1", { withUser: fakeWithUser }), { tokens: 2, grants: 1 });
assert.deepEqual(calls.map((c) => c[0]), ["withUser", "pat", "grant"]);
assert.deepEqual(await revokeAllAgentCredentials("", { withUser: fakeWithUser }), { tokens: 0, grants: 0 });

// Bağlantı: dört güvenlik olayı da iptali çağırır (DB'siz kaynak denetimi; entegrasyon testi ayrıca var).
const read = (f) => fs.readFileSync(new URL(f, import.meta.url), "utf8");
const reset = read("./password-reset.js");
const body = /async function revokePasswordSessions[\s\S]*?\n}\n/.exec(reset)[0];
assert.match(body, /revokeAllAgentCredentials\(userId\)/, "parola sıfırlama/değiştirme/geçici şifre");
const index = appSource;
const block = (start, len = 1400) => index.slice(index.indexOf(start), index.indexOf(start) + len);
assert.doesNotMatch(block('router.post("/logout"'), /revokeAllAgentCredentials\(userId\)/, "çıkış ajan bağlantılarını korur");
assert.match(block('router.post("/mfa/disable"', 700), /mfa\.disable[\s\S]*revokeAllAgentCredentials\(req\.user\.id\)/, "MFA kapatma");
assert.match(block("const ok = await admin.setUserStatus", 900), /revokeAllAgentCredentials\(req\.params\.id\)/, "hesap askıya alma");
assert.match(index, /sendAgentAccessGrantedMail\(\{ to: req\.user\.email, kind: "pat"/, "PAT oluşturma bildirimi");
assert.match(read("./agent-oauth-routes.js"), /notifyGrantCreated\(record\.userId/, "OAuth bağlantı bildirimi");

// Bildirim şablonu: etiket HTML'e kaçırılır.
const t = agentAccessGrantedTemplate({ lang: "tr", kind: "pat", label: "<img onerror=x>" });
assert.ok(!t.html.includes("<img onerror"));
assert.ok(t.text.includes("kişisel erişim anahtarı"));
console.log("PASS: parola olayları, çıkış, MFA kapatma ve askıya alma ajan jetonlarını/OAuth bağlantılarını iptal eder; yeni erişimde bildirim e-postası");
