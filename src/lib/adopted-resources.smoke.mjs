// Internal "mevcut kaynağı bağla": süzme, çift bağlama reddi, silme koruması, kota dışı sayım. Veritabanısız/Coolify'sız.
import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  AdoptError, adoptedStatusFromCoolify, describeResource, filterAdoptable, firstFqdn, normalizeAdoptKind,
  normalizeCoolifyUuid, normalizeAdoptName, makeAdoptedResources, makeEnsureTargetService,
} from "./adopted-resources.js";

const ok = (name) => console.log(`✓ ${name}`);
const rejects = async (promise) => { try { await promise; } catch (error) { return error.code; } return null; };

// durum + adres + açıklama
assert.equal(adoptedStatusFromCoolify("running:healthy"), "LIVE");
assert.equal(adoptedStatusFromCoolify("running:unhealthy"), "FAILED");
assert.equal(adoptedStatusFromCoolify("exited:unhealthy"), "STOPPED");
assert.equal(adoptedStatusFromCoolify(""), "STOPPED");
assert.equal(firstFqdn({ fqdn: "https://n8n.example.com/,http://b.example.com" }), "https://n8n.example.com");
assert.equal(firstFqdn({ applications: [{ fqdn: "https://glitch.example.com" }] }), "https://glitch.example.com");
assert.equal(firstFqdn({ fqdn: "javascript:alert(1)" }), null);
const svc = describeResource({ uuid: "abc12345", name: "n8n", service_type: "n8n", status: "running:healthy", server: { name: "srv1" }, environment: { name: "production", project: { name: "Altyapi" } } }, "SERVICE");
assert.deepEqual(svc, { uuid: "abc12345", name: "n8n", kind: "SERVICE", type: "n8n", status: "running:healthy", server: "srv1", fqdn: null, project: "Altyapi", environment: "production" });
ok("describe/status");

// bağlanabilir süzme
const all = [{ uuid: "a1", name: "x" }, { uuid: "b2", name: "y" }, { uuid: "", name: "z" }];
assert.deepEqual(filterAdoptable(all, ["a1"]).map((r) => r.uuid), ["b2"]);
assert.equal(filterAdoptable(all, []).length, 2);
ok("adoptable filtering");

// doğrulama
assert.equal(normalizeAdoptKind("service"), "SERVICE");
assert.throws(() => normalizeAdoptKind("DATABASE"), { code: "INVALID_KIND" });
assert.throws(() => normalizeCoolifyUuid("a b;"), { code: "INVALID_UUID" });
assert.equal(normalizeAdoptName("", "n8n"), "n8n");
assert.throws(() => normalizeAdoptName("", ""), { code: "INVALID_NAME" });

// sahte sql/withUser/coolify
const USER = "11111111-1111-1111-1111-111111111111";
function harness({ linked = [], role = "user", getResource } = {}) {
  const calls = { coolify: [], inserts: [], detached: [], ensure: 0 };
  const sql = async (strings) => {
    const text = strings.join("?");
    if (text.includes("admin_adopted_linked_uuids")) return linked.map((u) => ({ coolify_app_uuid: u }));
    if (text.includes("auth_user_role")) return [{ role }];
    if (text.includes("admin_list_adopted")) return [];
    if (text.includes("admin_detach_adopted")) { calls.detached.push(true); return [{ id: "d1", user_id: USER, name: "n8n", coolify_app_uuid: "abc12345" }]; }
    throw new Error(`beklenmeyen sorgu: ${text}`);
  };
  const withUser = async (_id, fn) => fn(async (strings, ...values) => { calls.inserts.push({ text: strings.join("?"), values }); return [{ id: "d1", name: values[2], status: values[3], domain: values[4], service_id: values[0] }]; });
  const coolify = {
    listApplications: async () => { calls.coolify.push("listApplications"); return [{ uuid: "app1", name: "App", build_pack: "dockerfile", status: "running:healthy" }]; },
    listServices: async () => { calls.coolify.push("listServices"); return [{ uuid: "abc12345", name: "n8n", service_type: "n8n", status: "running:healthy" }]; },
    getResource: getResource ?? (async (kind, uuid) => { calls.coolify.push(`getResource:${kind}:${uuid}`); return { uuid, name: "n8n", status: "running:healthy", fqdn: "https://n8n.example.com" }; }),
  };
  const service = makeAdoptedResources({ sql, withUser, coolify, ensureTargetService: async () => { calls.ensure += 1; return "svc-1"; } });
  return { service, calls };
}

{
  const { service, calls } = harness({ linked: ["app1"] });
  const list = await service.listAdoptable();
  assert.deepEqual(list.map((r) => r.uuid), ["abc12345"], "bağlı olan listelenmez");
  assert.ok(calls.coolify.every((c) => c.startsWith("list")), "yalnız okuma");
  ok("adoptable list excludes linked");
}
{
  const { service, calls } = harness({ role: "admin" });
  const result = await service.adopt({ coolifyUuid: "abc12345", kind: "service", userId: USER, name: "" });
  assert.equal(result.userId, USER);
  assert.equal(calls.ensure, 1);
  ok("adopt accepts an admin as owner");
}
{
  const { service, calls } = harness();
  const result = await service.adopt({ coolifyUuid: "abc12345", kind: "service", userId: USER, name: "" });
  assert.equal(result.status, "LIVE");
  assert.equal(result.domain, "https://n8n.example.com");
  assert.match(calls.inserts[0].text, /adopted/);
  assert.match(calls.inserts[0].text, /\$|\?/);
  assert.equal(calls.ensure, 1);
  ok("adopt inserts adopted row");
}
{
  const { service, calls } = harness({ linked: ["abc12345"] });
  assert.equal(await rejects(service.adopt({ coolifyUuid: "abc12345", kind: "SERVICE", userId: USER })), "ALREADY_ADOPTED");
  assert.equal(calls.inserts.length, 0);
  ok("duplicate adopt rejected");
}
{
  const { service } = harness({ role: null });
  assert.equal(await rejects(service.adopt({ coolifyUuid: "abc12345", kind: "SERVICE", userId: USER })), "USER_NOT_FOUND");
  const missing = harness({ getResource: async () => { const e = new Error("x"); e.status = 404; throw e; } });
  assert.equal(await rejects(missing.service.adopt({ coolifyUuid: "abc12345", kind: "SERVICE", userId: USER })), "RESOURCE_NOT_FOUND");
  ok("unknown user / resource rejected");
}
{
  // domain çakışması
  const dup = harness();
  const withUser = async () => { const e = new Error("dup"); e.code = "23505"; e.constraint_name = "deployments_domain_key"; throw e; };
  const sql = async (s) => (s.join("?").includes("auth_user_role") ? [{ role: "user" }] : []);
  const svc2 = makeAdoptedResources({ sql, withUser, coolify: { getResource: async () => ({ uuid: "abc12345", name: "n", status: "running", fqdn: "https://a.example.com" }) }, ensureTargetService: async () => "s" });
  assert.equal(await rejects(svc2.adopt({ coolifyUuid: "abc12345", kind: "SERVICE", userId: USER })), "DOMAIN_IN_USE");
  void dup;
  ok("domain collision gives clear error");
}
{
  const { service, calls } = harness();
  const out = await service.detach("22222222-2222-2222-2222-222222222222");
  assert.equal(out.coolifyUuid, "abc12345");
  assert.equal(calls.coolify.length, 0, "detach Coolify'a dokunmaz");
  ok("detach never touches Coolify");
}

// hedef hizmet: mevcut varsa onu kullan, yoksa "Altyapı" oluştur
{
  let created = null;
  const ensure = makeEnsureTargetService({
    sql: async () => [{ id: "container-basic" }],
    withUser: async (_u, fn) => fn(async () => []),
    createProject: async (u, input) => { created = input; return { id: "new-svc" }; },
    env: {},
  });
  assert.equal(await ensure(USER), "new-svc");
  assert.deepEqual(created, { planId: "container-basic", label: "Altyapı" });
  const existing = makeEnsureTargetService({ sql: async () => [], withUser: async (_u, fn) => fn(async () => [{ id: "old-svc" }]), createProject: async () => { throw new Error("açılmamalı"); }, env: {} });
  assert.equal(await existing(USER), "old-svc");
  ok("target service reuse / create");
}

assert.match(fs.readFileSync(new URL("./adopted-resources.js", import.meta.url), "utf8"), /id <> 'container-free'/, "Workspacede ücretsiz paket kimliği reddedilir");

// silme koruması
const deployments = fs.readFileSync(new URL("./deployments.js", import.meta.url), "utf8");
const index = appSource;
const removeBody = deployments.slice(deployments.indexOf("export async function removeDeployment"), deployments.indexOf("export async function getRuntimeDiagnosis"));
assert.ok(removeBody.indexOf("ADOPTED_RESOURCE_PROTECTED") > 0 && removeBody.indexOf("ADOPTED_RESOURCE_PROTECTED") < removeBody.indexOf("coolify.deleteResource"), "koruma Coolify silmeden önce");
assert.match(removeBody, /if \(deployment\.adopted\)[\s\S]*?return;/, "bağlı satır erken döner");
for (const fn of ["setEnvVar", "removeEnvVar", "setEnvBulk", "setCustomDomain", "removeCustomDomain", "setDeploymentExposure", "moveDeployment", "rollbackBuild"]) {
  const start = deployments.indexOf(`export async function ${fn}(`);
  assert.match(deployments.slice(start, start + 1600), /deployment\.adopted === true\) throw new DeployError\("ADOPTED_RESOURCE_PROTECTED"/, `${fn} bağlı kaynakta engelli`);
}
assert.match(index, /"ADOPTED_RESOURCE_PROTECTED"\]\.includes\(error\.code\)\) status = 409/);
ok("delete/env/domain/source protection");

// kota dışı
assert.match(deployments, /FROM deployments WHERE service_id = \$\{service\.id\} AND NOT adopted\) AS deployments/);
assert.match(deployments, /AND NOT adopted ORDER BY created_at/);
assert.match(fs.readFileSync(new URL("./services.js", import.meta.url), "utf8"), /AND NOT d\.adopted\) AS deployment_count/);
ok("adopted rows excluded from quota");

// uç + migration
for (const route of ['router.get("/admin/adoptable", internalModeOnly', 'router.post("/admin/adopt", internalModeOnly', 'router.delete("/admin/adopt/:deploymentId", internalModeOnly']) assert.ok(index.includes(route), route);
const migration = fs.readFileSync(new URL("../../db/210_adopted_resources.sql", import.meta.url), "utf8");
assert.match(migration, /ADD COLUMN IF NOT EXISTS adopted boolean NOT NULL DEFAULT false/);
assert.match(migration, /admin_detach_adopted[\s\S]*d\.adopted = true/);
assert.ok(!/coolify/i.test(migration.replace(/coolify_app_uuid|coolify_resource_kind|Coolify/g, "")), "migration yalnız sütun adlarında Coolify geçer");
console.log("✓ adopted resources");
process.exit(0);
