import assert from "node:assert/strict";
import { grantAdminReauth } from "./admin-reauth-grant.js";

function fakeMfa() {
  const calls = [];
  let n = 0;
  return {
    calls,
    api: {
      grantReauth: async (adminId) => { calls.push(["view", adminId]); return { token: `view-${++n}`, expiresInSeconds: 300 }; },
      grantActionReauth: async (adminId, method, path, credential) => {
        calls.push(["action", adminId, method, path, credential]);
        return { token: `action-${++n}`, expiresInSeconds: 300 };
      },
    },
  };
}

// Kapsamsız istek: yalnız görüntüleme onayı, eskisi gibi.
const plain = fakeMfa();
assert.deepEqual(await grantAdminReauth("a1", null, undefined, plain.api), { token: "view-1", expiresInSeconds: 300 });
assert.deepEqual(plain.calls, [["view", "a1"]]);

// İşlem isteği: kapsama bağlı işlem kanıtı + aynı şifreyle görüntüleme onayı.
const action = fakeMfa();
const result = await grantAdminReauth("a1", { method: "POST", path: "/admin/services/s1/status" }, undefined, action.api);
assert.deepEqual(result, {
  token: "action-1",
  expiresInSeconds: 300,
  view: { token: "view-2", expiresInSeconds: 300 },
});
assert.deepEqual(action.calls, [["action", "a1", "POST", "/admin/services/s1/status", undefined], ["view", "a1"]]);
assert.notEqual(result.token, result.view.token, "the action proof is never the reusable view token");

// Eşleştirme kimliği yalnız işlem kanıtına bağlanır, görüntüleme onayına sızmaz.
const pairing = fakeMfa();
const paired = await grantAdminReauth("a1", { method: "POST", path: "/admin/mobile-devices/pairing" }, "cred", pairing.api);
assert.equal(pairing.calls[0][4], "cred");
assert.deepEqual(Object.keys(paired.view).sort(), ["expiresInSeconds", "token"]);

console.log("✓ admin reauth: action proof stays scoped; the same password also refreshes the view grant");
