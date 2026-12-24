import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  validatePublicLabel, publicUrlFor, publicHostFor, internalPublicBaseDomain, internalPublicScheme, defaultPublicLabel,
  suggestPublicLabel, buildFqdnList, makePublicExposureAdminOnly, makePublicExposure, PublicExposureError, assertExposable, publicAppView,
} from "./internal-public-exposure.js";
import { INTERNAL_RESERVED_LABELS } from "./internal-app-host.js";

const env = { INTERNAL_MODE: "true", INTERNAL_APP_BASE_DOMAIN: "ws.acme.example" };

// Yapılandırma varsayılanları
assert.equal(internalPublicBaseDomain({}), "app.acme.example");
assert.equal(internalPublicScheme({}), "https");
assert.equal(internalPublicBaseDomain({ INTERNAL_PUBLIC_APP_BASE_DOMAIN: "https://Dis.Example.com/" }), "dis.example.com");
assert.equal(internalPublicScheme({ INTERNAL_PUBLIC_APP_SCHEME: "http" }), "http");
assert.equal(publicUrlFor("erp", {}), "https://erp.app.acme.example");
assert.equal(publicHostFor("erp", {}), "erp.app.acme.example");

// Etiket doğrulama
for (const ok of ["a", "erp", "erp-api", "a1", "0abc", `a${"b".repeat(38)}c`]) assert.equal(validatePublicLabel(ok), ok);
assert.equal(validatePublicLabel(" ERP-Api "), "erp-api");
for (const bad of ["", "-a", "a-", "a_b", "a.b", "a b", "ğ", "x".repeat(41), "a/b", "*"]) {
  assert.throws(() => validatePublicLabel(bad), (e) => e.code === "PUBLIC_SUBDOMAIN_INVALID" && e.status === 400, bad);
}
for (const word of INTERNAL_RESERVED_LABELS) {
  assert.throws(() => validatePublicLabel(word), (e) => e.code === "PUBLIC_SUBDOMAIN_RESERVED" && e.status === 400, word);
}

for (const word of ["panel", "api", "mcp", "proje"]) assert.ok(INTERNAL_RESERVED_LABELS.includes(word), `${word} ayrılmış olmalı`);

// Varsayılan etiket: iç adresin etiketi
assert.equal(defaultPublicLabel({ domain: "http://erp-api.ws.acme.example", name: "x" }, env), "erp-api");
assert.equal(defaultPublicLabel({ domain: "http://foo.sslip.io", name: "Stok Takip" }, env), "stok-takip");

// Öneri
assert.equal(suggestPublicLabel("erp", new Set(["erp"])), "erp-2");
assert.equal(suggestPublicLabel("erp", new Set(["erp", "erp-2", "erp-3"])), "erp-4");
assert.ok(suggestPublicLabel("a".repeat(40), new Set()).length <= 40);

// fqdn: iç http adres korunur, dış https eklenir, yineleme yok
assert.deepEqual(buildFqdnList(["http://erp.ws.acme.example/"], "https://erp.app.acme.example"), ["http://erp.ws.acme.example", "https://erp.app.acme.example"]);
assert.deepEqual(buildFqdnList(["http://erp.ws.acme.example"], null), ["http://erp.ws.acme.example"]);
assert.deepEqual(buildFqdnList(["http://a", "http://A"], "http://a"), ["http://a"]);

// Kullanıcı yolu kilidi: Internal kipinde 403, değilse geçer
{
  const run = (isInternal) => {
    let status = null; let body = null; let passed = false;
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    makePublicExposureAdminOnly(() => isInternal)({}, res, () => { passed = true; });
    return { status, body, passed };
  };
  const on = run(true);
  assert.equal(on.status, 403); assert.equal(on.body.code, "PUBLIC_EXPOSURE_ADMIN_ONLY"); assert.equal(on.passed, false);
  assert.equal(run(false).passed, true);
}

// index.js: tüm kullanıcı alan adı/erişim yolları kilitli, yönetici uçları kapılı
{
  const src = appSource;
  const guarded = [
    ['patch', '/deployments/:id/exposure'], ['put', '/deployments/:id/public-port'], ['delete', '/deployments/:id/public-port'],
    ['post', '/deployments/:id/domain/verification'], ['patch', '/deployments/:id/domain'], ['delete', '/deployments/:id/domain'],
    ['post', '/domains/connections/:deploymentId/check'], ['post', '/dns/domain-connect/start'], ['post', '/account-domains'],
    ['post', '/account-domains/:id/verify'], ['patch', '/account-domains/:id'], ['delete', '/account-domains/:id'],
    ['post', '/account-domains/:id/assign'],
  ];
  for (const [method, path] of guarded) {
    const line = src.split("\n").find((l) => l.startsWith(`router.${method}("${path}",`));
    assert.ok(line && /requireAuth, publicExposureAdminOnly,/.test(line), `${method} ${path} kilitli olmalı`);
  }
  assert.match(src, /"\/domains\/registrations",\s*\n\s*requireAuth, publicExposureAdminOnly,/);
  assert.match(src, /router\.post\("\/admin\/deployments\/:id\/public", internalModeOnly, admin\.requireAdminActionReauth,/);
  assert.match(src, /router\.get\("\/admin\/public-apps", internalModeOnly, admin\.requireAdminUnlocked,/);
  assert.match(src, /DEPLOYMENT_PUBLIC_EXPOSE/);
}

// Desteklenmeyen kaynaklar
const app = (extra = {}) => ({ id: "d1", name: "ERP", status: "LIVE", coolify_resource_kind: "APPLICATION", coolify_app_uuid: "u1", domain: "http://erp.ws.acme.example", exposure: "PUBLIC", ...extra });
assert.doesNotThrow(() => assertExposable(app()));
for (const bad of [{ coolify_resource_kind: "SERVICE" }, { coolify_app_uuid: null }, { adopted: true }, { adopted_at: "2026-12-01" }, { build_pack: "dockercompose" }, { exposure: "PRIVATE" }, { domain: null }]) {
  assert.throws(() => assertExposable(app(bad)), (e) => e.code === "PUBLIC_EXPOSURE_UNSUPPORTED" && e.status === 400, JSON.stringify(bad));
}

// Hizmet akışı (sahte bağımlılıklar)
function harness({ rows = new Map(), failCoolify = false } = {}) {
  const calls = [];
  const state = { deployments: new Map([["d1", app()], ["d2", app({ id: "d2", domain: "http://stok.ws.acme.example" })]]) };
  const tx = (strings, ...values) => {
    const sqlText = strings.join("?");
    if (/SET public_domain = \?,/.test(sqlText) && /public_exposed_by = \?,/.test(sqlText) && !/NULL, public_exposed_at/.test(sqlText)) {
      const [host, by, id] = [values[0], values[1], values[2]];
      for (const [otherId, d] of state.deployments) if (otherId !== id && String(d.public_domain || "") === host) { const e = new Error("dup"); e.code = "23505"; throw e; }
      Object.assign(state.deployments.get(id), { public_domain: host, public_exposed_by: by, public_exposed_at: "now" });
    } else if (/WHERE id = \? AND lower\(public_domain\)/.test(sqlText)) {
      Object.assign(state.deployments.get(values[3]), { public_domain: values[0], public_exposed_at: values[1], public_exposed_by: values[2] });
    } else if (/SET public_domain = NULL/.test(sqlText)) {
      Object.assign(state.deployments.get(values[0]), { public_domain: null, public_exposed_by: null, public_exposed_at: null });
    }
    return Promise.resolve([]);
  };
  const svc = makePublicExposure({
    env: {},
    getOwner: async (id) => (state.deployments.has(id) ? "owner1" : null),
    findDeployment: async (_o, id) => ({ ...state.deployments.get(id) }),
    withUser: async (_o, fn) => fn(tx),
    takenHosts: async (hosts) => hosts.filter((h) => [...state.deployments.values()].some((d) => d.public_domain === h) || h === "erp-2.app.acme.example").map((host) => ({ host })),
    coolify: {
      setApplicationDomains: async (uuid, domains) => { calls.push(["domains", uuid, domains]); if (failCoolify) throw new Error("coolify down"); },
      restartApplication: async (uuid) => { calls.push(["restart", uuid]); },
    },
  });
  return { svc, calls, state };
}

{
  const { svc, calls, state } = harness();
  const r = await svc.enable("admin1", "d1");
  assert.equal(r.publicUrl, "https://erp.app.acme.example");
  assert.deepEqual(calls[0], ["domains", "u1", ["http://erp.ws.acme.example", "https://erp.app.acme.example"]]);
  assert.deepEqual(calls[1], ["restart", "u1"]);
  assert.equal(state.deployments.get("d1").public_domain, "erp.app.acme.example");
  assert.equal(state.deployments.get("d1").public_exposed_by, "admin1");

  // aynı ad tekrar: değişiklik yok
  calls.length = 0;
  assert.equal((await svc.enable("admin1", "d1")).changed, false);
  assert.equal(calls.length, 0);

  // çakışma: 409 + öneri (erp-2 de doluysa erp-3)
  await assert.rejects(() => svc.enable("admin1", "d2", { subdomain: "erp" }), (e) => e.status === 409 && e.code === "PUBLIC_SUBDOMAIN_TAKEN" && e.extra.suggestion === "erp-3");
  assert.equal(state.deployments.get("d2").public_domain, undefined);

  // özel ad
  const r2 = await svc.enable("admin1", "d2", { subdomain: "Stok-Takip" });
  assert.equal(r2.publicUrl, "https://stok-takip.app.acme.example");

  // geçersiz/ayrılmış
  await assert.rejects(() => svc.enable("admin1", "d2", { subdomain: "api" }), (e) => e.code === "PUBLIC_SUBDOMAIN_RESERVED");
  await assert.rejects(() => svc.enable("admin1", "d2", { subdomain: "a_b" }), (e) => e.code === "PUBLIC_SUBDOMAIN_INVALID");
  await assert.rejects(() => svc.enable("admin1", "yok"), (e) => e.status === 404);

  // kapatma: yalnız iç adres kalır
  calls.length = 0;
  const off = await svc.disable("admin1", "d1");
  assert.equal(off.changed, true);
  assert.deepEqual(calls[0], ["domains", "u1", ["http://erp.ws.acme.example"]]);
  assert.equal(state.deployments.get("d1").public_domain, null);
  assert.equal((await svc.disable("admin1", "d1")).changed, false);
}

{
  // Coolify hatasında veri tabanı geri alınır
  const { svc, state } = harness({ failCoolify: true });
  await assert.rejects(() => svc.enable("admin1", "d1"), /coolify down/);
  assert.equal(state.deployments.get("d1").public_domain ?? null, null);
}

// Liste görünümü
const view = publicAppView({ id: "d1", name: "ERP", owner_id: "o", owner_email: "a@acme.example", internal_url: "http://erp.ws.acme.example", public_domain: "erp.app.acme.example", public_exposed_at: "t", public_exposed_by: "ad", exposed_by_email: "y@acme.example", status: "LIVE" }, {});
assert.equal(view.publicUrl, "https://erp.app.acme.example");
assert.equal(view.exposedBy.email, "y@acme.example");
assert.equal(view.owner.email, "a@acme.example");

// Internal kipinde iç adres üretimi http kalır (genel kip https)
{
  const { managedDomainFor } = await import("./coolify.js");
  const saved = { m: process.env.INTERNAL_MODE, s: process.env.INTERNAL_APP_SCHEME };
  process.env.INTERNAL_MODE = "true"; delete process.env.INTERNAL_APP_SCHEME;
  assert.equal(managedDomainFor("x", "ws.acme.example"), "http://x.ws.acme.example");
  for (const [k, v] of [["INTERNAL_MODE", saved.m], ["INTERNAL_APP_SCHEME", saved.s]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

// Geçiş dosyası: yalnız ekleme, IF NOT EXISTS, yıkıcı ifade yok
{
  const sqlText = await readFile(new URL("../../db/211_internal_public_exposure.sql", import.meta.url), "utf8");
  const code = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
  assert.ok(!/\b(DROP|TRUNCATE|DELETE FROM)\b/i.test(code));
  assert.match(code, /ADD COLUMN IF NOT EXISTS public_domain text/);
  assert.match(code, /CREATE UNIQUE INDEX IF NOT EXISTS deployments_public_domain_lower_key/);
}
console.log("✓ Internal public exposure: labels, fqdn list, collision, admin-only guards, unsupported kinds, migration");
