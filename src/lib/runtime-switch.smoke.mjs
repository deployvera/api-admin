import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { switchRuntime, RuntimeSwitchError } from "./runtime-switch.js";
import { readinessBlockers, envForEngine } from "./runtime-readiness.js";
import { createEngineClient } from "./engine-runtime.js";

const base = {
  id: "11111111-2222-3333-4444-555555555555", name: "Site", status: "LIVE", runtime: "COOLIFY", engine_workload_id: null,
  repo_url: "https://github.com/acme/site", branch: "main", source_provider: "PUBLIC", build_pack: "nixpacks", port: 3000,
  domain: "https://site-ab12.apps.deployvera.com", custom_domain: "example.com", custom_domain_www: true, plan_id: "container-free",
  coolify_app_uuid: "app-1", coolify_resource_kind: "APPLICATION", client_ip_mode: "PROXY",
};
const codes = (input) => readinessBlockers(input).map((b) => b.code);

// Hazırlık: temiz proje engelsiz; her desteklenmeyen özellik kendi koduyla engel.
assert.deepEqual(codes({ deployment: base, app: { build_pack: "nixpacks" } }), []);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "dockerfile" } }), []);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "dockercompose" } }), ["COMPOSE_BUILD_PACK"]);
assert.deepEqual(codes({ deployment: { ...base, coolify_resource_kind: "SERVICE" }, app: {} }), ["COMPOSE_BUILD_PACK"]);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "static" } }), []);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "nixpacks", is_static: true, publish_directory: "/dist" } }), []);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "dockerfile", is_static: true } }), ["STATIC_BUILD_PACK"]);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "nixpacks" }, managed: 1 }), ["MANAGED_DATABASE_ATTACHED"]);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "nixpacks" }, storages: { persistent_storages: [{ name: "data", mount_path: "/data" }], file_storages: [] } }), ["PERSISTENT_VOLUMES"]);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "nixpacks" }, storages: { persistent_storages: [], file_storages: [{}] } }), ["FILE_MOUNTS"]);
assert.deepEqual(codes({ deployment: { ...base, client_ip_mode: "TRANSPARENT" }, app: { build_pack: "nixpacks" } }), []);
assert.deepEqual(codes({ deployment: { ...base, source_provider: "ZIP", repo_url: null }, app: { build_pack: "nixpacks" } }), ["ZIP_SOURCE"]);
for (const url of ["git@github.com:acme/site.git", "ssh://git@github.com/acme/site", "http://github.com/acme/site", "https://user:pw@github.com/acme/site", ""]) {
  assert.deepEqual(codes({ deployment: { ...base, repo_url: url }, app: { build_pack: "nixpacks" } }), ["NON_HTTPS_SOURCE"], url);
}
assert.deepEqual(codes({ deployment: { ...base, status: "BUILDING" }, app: { build_pack: "nixpacks" } }), ["BUILD_IN_PROGRESS"]);
assert.deepEqual(codes({ deployment: base, app: { build_pack: "nixpacks", is_http_basic_auth_enabled: true } }), ["PREVIEW_AUTH_ENABLED"]);
assert.deepEqual(
  codes({ deployment: { ...base, client_ip_mode: "TRANSPARENT", source_provider: "ZIP" }, app: { build_pack: "dockercompose" }, managed: 2, storages: [{ name: "data", mount_path: "/data" }] }).sort(),
  ["COMPOSE_BUILD_PACK", "MANAGED_DATABASE_ATTACHED", "PERSISTENT_VOLUMES", "ZIP_SOURCE"].sort(),
  "engeller tek yanıtta toplu listelenir",
);

// Ortam tohumlama: önizleme/derleme sınırı/PORT atlanır; değerler yalnız gövdede, atlananlar yalnız AD olarak raporlanır.
{
  const { vars, skipped } = envForEngine([
    { key: "DATABASE_URL", value: "postgres://secret", is_runtime: true, is_buildtime: false },
    { key: "NEXT_PUBLIC_X", value: "1", is_runtime: true, is_buildtime: true },
    { key: "BUILD_ONLY", value: "1", is_runtime: false, is_buildtime: true },
    { key: "PATH", value: "/x", is_runtime: true, is_buildtime: true },
    { key: "DEPLOYVERA_BUILD_MEMORY", value: "2g" },
    { key: "PORT", value: "80" },
    { key: "PREVIEW_ONLY", value: "x", is_preview: true },
    { key: "bad key", value: "x" },
  ]);
  assert.deepEqual(vars, {
    DATABASE_URL: { value: "postgres://secret", scope: "runtime" },
    NEXT_PUBLIC_X: { value: "1", scope: "both" },
    BUILD_ONLY: { value: "1", scope: "build" },
    PATH: { value: "/x", scope: "runtime" },
  });
  assert.deepEqual(skipped, ["PORT", "bad key"]);
}

// Geçiş akışı.
const make = (over = {}) => {
  const calls = []; const writes = [];
  const fetchImpl = async (url, init) => {
    calls.push({ method: init.method, path: new URL(url).pathname, body: init.body ? JSON.parse(init.body) : undefined });
    if (over.conflict && init.method === "POST" && new URL(url).pathname === "/v1/workloads") return { ok: false, status: 409, text: async () => "" };
    if (init.method === "GET") return { ok: true, status: 200, text: async () => JSON.stringify({ spec: { databases: [{ id: "dv-aaaaaaaaaaaa", env: "DATABASE_URL" }] } }) };
    return { ok: true, status: 201, text: async () => "{}" };
  };
  const coolifyWrites = [];
  const deps = {
    enabled: () => over.enabled ?? true,
    findDeployment: async () => ({ ...base, ...(over.deployment ?? {}) }),
    getApplication: async () => ({ build_pack: "dockerfile", base_directory: "/api", dockerfile_location: "/Dockerfile.prod", health_check_enabled: true, health_check_path: "/up", ...(over.app ?? {}) }),
    listStorages: async () => over.storages ?? { persistent_storages: [] },
    listScheduledTasks: async () => over.tasks ?? [],
    countManaged: async () => over.managed ?? 0,
    listEnvs: async () => [{ key: "A", value: "secret-value", is_runtime: true }],
    setRuntime: async (...args) => writes.push(args),
    client: () => createEngineClient({ env: { ENGINE_RUNTIME_ENABLED: "true", ENGINE_RUNTIME_URL: "http://engine.test", ENGINE_RUNTIME_TOKEN: "tok" }, fetchImpl }),
  };
  return { deps, calls, writes, coolifyWrites };
};
const input = { ownerId: "owner", deploymentId: base.id, runtime: "ENGINE", confirm: "Site" };

{ // bayrak kapalı: reddedilir, hiçbir şey yazılmaz
  const { deps, calls, writes } = make({ enabled: false });
  await assert.rejects(switchRuntime(input, deps), { code: "RUNTIME_SWITCH_DISABLED" });
  assert.equal(calls.length + writes.length, 0);
}
{ // onay: ad birebir aynı olmalı
  for (const confirm of [undefined, "", "site", "Site ", 5]) {
    const { deps, calls, writes } = make();
    await assert.rejects(switchRuntime({ ...input, confirm }, deps), { code: "CONFIRM_MISMATCH" });
    assert.equal(calls.length + writes.length, 0);
  }
  await assert.rejects(switchRuntime({ ...input, runtime: "NOPE" }, make().deps), { code: "RUNTIME_INVALID" });
}
{ // engeller: 409 + liste, motora ve veritabanına hiçbir yazma
  const { deps, calls, writes } = make({ managed: 1, app: { build_pack: "dockercompose" } });
  const error = await switchRuntime(input, deps).catch((e) => e);
  assert.ok(error instanceof RuntimeSwitchError);
  assert.equal(error.code, "RUNTIME_NOT_READY");
  assert.equal(error.status, 409);
  assert.deepEqual(error.blockers.map((b) => b.code).sort(), ["COMPOSE_BUILD_PACK", "MANAGED_DATABASE_ATTACHED"]);
  assert.equal(calls.length + writes.length, 0);
}
{ // başarılı geçiş: iş yükü replicas 0 + hosts boş, ortam tohumlanır, bayrak EN SON çevrilir
  const { deps, calls, writes } = make();
  const result = await switchRuntime(input, deps);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ["POST /v1/workloads", "PUT /v1/workloads/dv-111111112222/env"]);
  const body = calls[0].body;
  assert.equal(body.replicas, 0);
  assert.deepEqual(body.hosts, []);
  assert.equal(body.spec.strategy, "dockerfile");
  assert.deepEqual(body.source, { kind: "git", url: base.repo_url, ref: "main", base_directory: "api", dockerfile: "Dockerfile.prod" });
  assert.deepEqual(body.spec.health, { path: "/up" });
  assert.deepEqual(body.spec.build, { memory_mb: 2048, cpus: 1 });
  assert.deepEqual(body.spec.edge.noindex_hosts, []);
  assert.deepEqual(calls[1].body, { vars: { A: { value: "secret-value", scope: "runtime" } } });
  assert.deepEqual(writes, [["owner", base.id, "COOLIFY", "dv-111111112222"], ["owner", base.id, "ENGINE", "dv-111111112222"]]);
  assert.deepEqual(result, { runtime: "ENGINE", workloadId: "dv-111111112222", changed: true, envSkipped: [], clientIpHeaderOnly: false, warnings: [], volumes: [] });
}
{ // statik site: yayın klasörü, tek sayfa kipi ve derleme komutları taşınır; başlangıç komutu motorun web sunucusudur
  const { deps, calls } = make({ app: {
    build_pack: "railpack", dockerfile_location: "/Dockerfile", publish_directory: "/dist", ports_exposes: "80", settings: { is_static: true, is_spa: true },
    install_command: "npm ci", build_command: "npm run build", start_command: "npm start",
  } });
  await switchRuntime(input, deps);
  const { spec, source } = calls[0].body;
  assert.deepEqual([spec.strategy, spec.publish_directory, spec.spa, source.dockerfile], ["railpack", "/dist", true, undefined]);
  assert.deepEqual(calls[1].body.vars, {
    A: { value: "secret-value", scope: "runtime" }, RAILPACK_INSTALL_CMD: { value: "npm ci", scope: "build" }, RAILPACK_BUILD_CMD: { value: "npm run build", scope: "build" },
  });
}
{ // dağıtım sonrası komut ve zamanlanmış görevler: bayrak çevrilmeden önce yazılır, kapalı görev kapalı kalır
  const { deps, calls, writes } = make({
    app: { post_deployment_command: "php artisan migrate \\\n --force" },
    tasks: [
      { uuid: "abcdefghijkl", name: "Gece Yedeği", command: "node backup.js", frequency: "daily", timeout: 600, enabled: true },
      { uuid: "mnopqrstuvwx", name: "Rapor", command: "node report.js", frequency: "*/15 * * * *", enabled: false },
    ],
  });
  const result = await switchRuntime(input, deps);
  assert.deepEqual(calls[0].body.spec.post_deploy, { command: "php artisan migrate \\  --force" });
  assert.deepEqual(calls.slice(2).map((c) => [c.method, c.path, c.body]), [
    ["PUT", "/v1/workloads/dv-111111112222/tasks/gece-yedegi-abcdefgh", { cron: "0 0 * * *", command: "node backup.js", timeout_seconds: 600, enabled: true }],
    ["PUT", "/v1/workloads/dv-111111112222/tasks/rapor-mnopqrst", { cron: "*/15 * * * *", command: "node report.js", timeout_seconds: 300, enabled: false }],
  ]);
  assert.equal(writes.at(-1)[2], "ENGINE");
  assert.deepEqual(result.warnings.map((w) => w.code), ["POST_DEPLOY_STRICTER", "SCHEDULED_TASKS_UTC"]);
}
{ // görev yazılamazsa bayrak çevrilmez
  const { deps, writes } = make({ tasks: [{ uuid: "abcdefghijkl", name: "x", command: "true", frequency: "hourly" }] });
  const good = deps.client();
  deps.client = () => ({ ...good, putTask: async () => { throw Object.assign(new Error("x"), { name: "EngineRuntimeError", status: 400 }); } });
  await assert.rejects(switchRuntime(input, deps), { name: "EngineRuntimeError" });
  assert.deepEqual(writes.map((w) => w[2]), ["COOLIFY"]);
}
{ // kalıcı depolama: onaysız istek iş yükünü hazırlar ama durur; yalnız volumesCopied === true bayrağı çevirir
  const storages = { persistent_storages: [{ name: "app-1-dv-data", mount_path: "/app/data" }], file_storages: [] };
  const volumes = [{ coolifyVolume: "app-1-dv-data", engineVolume: "engine_dv-111111112222_dv-data", mountPath: "/app/data" }];
  for (const volumesCopied of [undefined, false, "true", 1]) {
    const { deps, calls, writes } = make({ storages });
    const error = await switchRuntime({ ...input, volumesCopied }, deps).catch((e) => e);
    assert.deepEqual([error.code, error.status, error.blockers.map((b) => b.code), error.volumes], ["RUNTIME_NOT_READY", 409, ["PERSISTENT_VOLUMES"], volumes]);
    assert.match(error.blockers[0].message, /^Önce veri kopyalanmalı/);
    assert.deepEqual(calls[0].body.spec.volumes, [{ name: "dv-data", path: "/app/data" }]);
    assert.equal(calls[0].body.replicas, 0);
    assert.deepEqual(writes.map((w) => w[2]), ["COOLIFY"], "veri kopyalanmadan bayrak çevrilmez");
  }
  const copied = make({ storages, conflict: true });
  const result = await switchRuntime({ ...input, volumesCopied: true }, copied.deps);
  assert.deepEqual(result.volumes, volumes);
  assert.equal(copied.calls[2].method, "PATCH");
  assert.deepEqual(copied.calls[2].body.spec.volumes, [{ name: "dv-data", path: "/app/data" }]);
  assert.equal(copied.writes.at(-1)[2], "ENGINE");
  // Başka engel de varsa motora hiç yazılmaz.
  const other = make({ storages, managed: 1 });
  await assert.rejects(switchRuntime({ ...input, volumesCopied: true }, other.deps), { code: "RUNTIME_NOT_READY" });
  assert.equal(other.calls.length + other.writes.length, 0);
}
{ // şeffaf IP isteyen proje: ayar kapalıyken header kipiyle kurulur ve yanıt bunu söyler
  const { deps, calls } = make({ deployment: { client_ip_mode: "TRANSPARENT" } });
  assert.equal((await switchRuntime(input, deps)).clientIpHeaderOnly, true);
  assert.equal(calls[0].body.spec.client_ip_mode, "header");
}
{ // iş yükü zaten varsa (409) yamalanır; PATCH gövdesi id/replicas taşımaz
  const { deps, calls, writes } = make({ conflict: true });
  await switchRuntime(input, deps);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ["POST /v1/workloads", "GET /v1/workloads/dv-111111112222", "PATCH /v1/workloads/dv-111111112222", "PUT /v1/workloads/dv-111111112222/env"]);
  assert.equal(calls[2].body.id, undefined);
  assert.equal(calls[2].body.replicas, undefined);
  assert.deepEqual(calls[2].body.spec.databases, [{ id: "dv-aaaaaaaaaaaa", env: "DATABASE_URL" }], "veritabanı bağı korunur");
  assert.equal(writes.length, 2);
}
{ // motor hatası: bayrak çevrilmez, iş yükü kimliği silme yolu için yine kayıtlı
  const { deps, writes } = make();
  deps.client = () => createEngineClient({ env: { ENGINE_RUNTIME_ENABLED: "true", ENGINE_RUNTIME_URL: "http://engine.test", ENGINE_RUNTIME_TOKEN: "tok" }, fetchImpl: async () => ({ ok: false, status: 503, text: async () => "" }) });
  await assert.rejects(switchRuntime(input, deps), { name: "EngineRuntimeError" });
  assert.deepEqual(writes, [["owner", base.id, "COOLIFY", "dv-111111112222"]]);
}
{ // COOLIFY'a dönüş yalnız bayrağı çevirir; motora çağrı yok; zaten o çalışma zamanındaysa değişiklik yok
  const { deps, calls, writes } = make({ deployment: { runtime: "ENGINE", engine_workload_id: "dv-111111112222" } });
  const back = await switchRuntime({ ...input, runtime: "COOLIFY" }, deps);
  assert.equal(back.changed, true);
  assert.equal(calls.length, 0);
  assert.deepEqual(writes, [["owner", base.id, "COOLIFY", null]]);
  const same = make();
  assert.equal((await switchRuntime({ ...input, runtime: "COOLIFY" }, same.deps)).changed, false);
  assert.equal(same.writes.length, 0);
}

// Kaynak denetimi: uç yalnız yönetici yeniden kimlik doğrulamasıyla, denetim kaydıyla; migration geri alma satırı ve kısıtlar.
const index = appSource;
const route = index.slice(index.indexOf('"/admin/deployments/:id/runtime"') - 40, index.indexOf('"/admin/deployments/:id/runtime"') + 1400);
assert.match(route, /router\.post\(\s*"\/admin\/deployments\/:id\/runtime",\s*admin\.requireAdminActionReauth,\s*reqBody\(\["runtime", "confirm"\]\)/);
assert.match(route, /admin\.logAdmin\(req, "DEPLOYMENT_RUNTIME_SWITCH"/);
const migration = readFileSync(new URL("../../db/262_deployment_runtime.sql", import.meta.url), "utf8");
assert.match(migration, /^-- Geri almak:|\n-- Geri almak:/);
assert.match(migration, /runtime text NOT NULL DEFAULT 'COOLIFY'/);
assert.match(migration, /CHECK \(runtime IN \('COOLIFY', 'ENGINE'\)\)/);
assert.match(migration, /deployments_engine_workload_id_key UNIQUE \(engine_workload_id\)/);
assert.match(migration, /REVOKE ALL ON FUNCTION deployment_runtime_lookup\(text\) FROM PUBLIC/);
// Müşteri yanıtlarında motor iş yükü kimliği gizlenir.
assert.match(readFileSync(new URL("./customer-deployment-view.js", import.meta.url), "utf8"), /"engine_workload_id"/);
console.log("PASS: readiness blockers, admin switch needs flag + exact confirm, no traffic/Coolify writes, flag flips last, audited admin route");
