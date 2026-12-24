import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { engineCron, engineExtras, envForEngine, makeReadinessReport, readReadinessInput, readinessBlockers, readinessWarnings, tasksForEngine, volumesForEngine } from "./runtime-readiness.js";

const base = {
  id: "11111111-2222-3333-4444-555555555555", name: "Site", status: "LIVE", runtime: "COOLIFY", repo_url: "https://github.com/acme/site",
  source_provider: "GITHUB", build_pack: "dockerfile", port: 3000, domain: "https://site-ab12.apps.deployvera.com", custom_domain: "example.com",
  coolify_app_uuid: "app-1", coolify_resource_kind: "APPLICATION",
};
const blockers = (over = {}) => readinessBlockers({ deployment: base, app: { build_pack: "dockerfile" }, ...over });
const blocked = (over) => blockers(over).map((b) => b.code);
const warned = (over = {}) => readinessWarnings({ deployment: base, app: { build_pack: "dockerfile" }, ...over }).map((w) => w.code);
const app = (fields) => ({ build_pack: "dockerfile", ...fields });

// Coolify'ın olağan kaydı (platform bayrakları, üretilmiş yönlendirme etiketleri, varsayılanlar) ne engel ne uyarı üretir.
{
  const usual = app({
    uuid: "app-1", post_deployment_command: null, pre_deployment_command: null, custom_docker_run_options: "--init --cgroup-parent=dv.slice --security-opt=no-new-privileges:true",
    custom_labels: Buffer.from("traefik.enable=true\ncaddy_0=https://x\ncoolify.managed=true").toString("base64"), ports_exposes: "3000", ports_mappings: null,
    redirect: "both", git_commit_sha: "HEAD", watch_paths: null, fqdn: "https://site-ab12.apps.deployvera.com,https://example.com,https://www.example.com",
    health_check_enabled: true, health_check_path: "/", health_check_method: "GET", health_check_return_code: 200, health_check_scheme: "http", health_check_host: "localhost",
    health_check_start_period: 5, health_check_retries: 10, health_check_interval: 5, settings: { is_static: false, is_container_label_readonly_enabled: true },
  });
  assert.deepEqual(blocked({ app: usual }), []);
  assert.deepEqual(warned({ app: usual }), []);
  assert.equal(engineExtras({ deployment: base, app: usual }).body.healthTimeoutSeconds, undefined);
}

// Karşılığı olmayan her ayar kendi koduyla engel.
for (const [code, over] of [
  ["PRE_DEPLOY_COMMAND", { app: app({ pre_deployment_command: "php artisan down" }) }],
  ["POST_DEPLOY_COMMAND", { app: app({ post_deployment_command: "x".repeat(2049) }) }],
  ["CUSTOM_DOCKER_OPTIONS", { app: app({ custom_docker_run_options: "--init --shm-size=1g --env \"TOKEN=super -secret\"" }) }],
  ["PORT_MAPPINGS", { app: app({ ports_mappings: "8080:3000" }) }],
  ["DOCKERFILE_TARGET", { app: app({ dockerfile_target_build: "prod" }) }],
  ["INLINE_DOCKERFILE", { app: app({ dockerfile: "FROM nginx" }) }],
  ["SETTINGS_UNREADABLE", { app: app({ uuid: "app-1" }) }],
  ["SETTINGS_UNREADABLE", { tasks: [{ uuid: "t1", name: "x", frequency: "daily" }] }],
  ["PRIVATE_EXPOSURE", { deployment: { ...base, exposure: "PRIVATE" } }],
  ["COOLIFY_RESOURCE_MISSING", { deployment: { ...base, coolify_app_uuid: null } }],
  ["UNSUPPORTED_BUILD_PACK", { app: { build_pack: "dockerimage" } }],
  ["STATIC_PUBLISH_DIRECTORY", { app: { build_pack: "railpack", is_static: true, publish_directory: "/../etc" } }],
  ["TOO_MANY_SCHEDULED_TASKS", { tasks: Array.from({ length: 11 }, (_, i) => ({ uuid: `t${i}`, name: "x", command: "true", frequency: "daily" })) }],
]) assert.deepEqual(blocked(over), [code], code);
{
  const [options] = blockers({ app: app({ custom_docker_run_options: "--shm-size=1g --env \"TOKEN=super -secret\"" }) });
  assert.match(options.message, /--shm-size, --env$/);
  assert.ok(!options.message.includes("secret"));
}

// Zamanlanmış görev: motorun cron kuralı, süre, kabuk; komut metni iletiye girmez.
assert.equal(engineCron("@weekly"), "0 0 * * 0");
assert.equal(engineCron(" 0  3 * * 1-5 "), "0  3 * * 1-5");
for (const good of ["*/15 * * * *", "1,15 0-6/2 1 12 7"]) assert.equal(engineCron(good), good);
for (const bad of ["", "5/10 * * * *", "60 * * * *", "* * * *", "0 0 * * MON", "*/0 * * * *", "9-3 * * * *", "* * 0 * *", "@reboot"]) assert.equal(engineCron(bad), null, bad);
for (const over of [{ frequency: "@reboot" }, { timeout: 7200 }, { use_shell: false }, { command: "" }]) {
  const [found, ...rest] = blockers({ tasks: [{ uuid: "t1", name: "Yedek", command: "echo gizli", frequency: "daily", ...over }] });
  assert.deepEqual([found.code, rest.length], ["SCHEDULED_TASK_UNSUPPORTED", 0]);
  assert.ok(found.message.includes("Yedek") && !found.message.includes("gizli"));
}
assert.match(tasksForEngine([{ uuid: "Ab_12345678", name: "Şu ÇOK uzun görev adı, otuz karakteri rahatça aşıyor", command: "x", frequency: "daily" }])[0].name, /^[a-z0-9]+(-[a-z0-9]+)*$/);

// Birimler: ad kararlı, önek atılır; bağlanamayacak birim volumesCopied ile de açılmaz.
assert.deepEqual(volumesForEngine(base, [{ name: "app-1_Uploads", mount_path: "/uploads/" }])[0],
  { name: "app-1-uploads", coolifyVolume: "app-1_Uploads", engineVolume: "engine_dv-111111112222_app-1-uploads", mountPath: "/uploads", hostPath: false });
for (const storages of [
  [{ name: "a", mount_path: "/data", host_path: "/srv/a" }], [{ name: "a", mount_path: "/etc/app" }], [{ name: "a", mount_path: "data" }], [{ name: "", mount_path: "/data" }],
  [{ name: "a", mount_path: "/data" }, { name: "b", mount_path: "/data/in" }], [{ name: "a", mount_path: "/x" }, { name: "A", mount_path: "/y" }], [{ name: "a", mount_path: "/a/../b" }],
]) assert.deepEqual(blocked({ storages, volumesCopied: true }), ["VOLUME_UNSUPPORTED"], JSON.stringify(storages));
assert.deepEqual(blocked({ storages: [{ name: "a", mount_path: "/data" }, { name: "b", mount_path: "/data2" }], volumesCopied: true }), []);

// İç ağ adresi: yalnız değişken adı görünür; dış adresler engel değildir.
{
  const envs = [
    { key: "DATABASE_URL", value: "postgres://u:parola@abcdefghijklmnopqrstuvwx:5432/db" }, { key: "API", value: "http://dv-abcdefghijklmnopqrstuvwx:3000" },
    { key: "REDIS_HOST", value: "abcdefghijklmnopqrstuvwx" }, { key: "OUT", value: "https://db.abcdefghijklmnopqrstuvwx.supabase.co/x" },
    { key: "SECRET", value: "abcdefghijklmnopqrstuvwx" }, { key: "OLD", value: "http://dv-abcdefghijklmnopqrstuvwx", is_preview: true },
  ];
  const [found, ...rest] = blockers({ envs });
  assert.deepEqual([found.code, rest.length], ["INTERNAL_NETWORK_ADDRESS", 0]);
  assert.match(found.message, /: DATABASE_URL, API, REDIS_HOST$/);
  // Aynı sahibin veritabanıysa adı ve taşınabilirliği söylenir; adres, parola ve değer yazılmaz.
  const uuid = "abcdefghijklmnopqrstuvwx";
  for (const [engine, image, version, movable] of [
    ["POSTGRESQL", "postgres:16-alpine", "16", true], ["POSTGRESQL", "docker.io/library/postgres:18.1", "18", true], ["POSTGRESQL", "postgres:15-alpine", "15", false],
    ["POSTGRESQL", "postgis/postgis:16-3.4", null, null], ["POSTGRESQL", "postgres:latest", null, null], ["POSTGRESQL", undefined, null, null],
    ["REDIS", "redis:7.2", "7", true], ["REDIS", "redis:6", "6", false], ["REDIS", "valkey/valkey:9-alpine", "9", true], ["MYSQL", "mysql:8", null, false], ["MONGODB", "mongo:8", null, false],
  ]) {
    const [note] = blockers({ envs: envs.slice(0, 1), databases: [{ coolify_uuid: uuid, name: "Mağaza", engine, image }] });
    assert.deepEqual([note.code, note.databases], ["INTERNAL_NETWORK_ADDRESS", [{ env: "DATABASE_URL", name: "Mağaza", engine, version, movable }]], image);
    assert.match(note.message, movable === null ? /anlaşılamadı/ : movable ? /motora taşınabilir/ : /motora taşınamaz/);
    assert.ok(!JSON.stringify(note).includes(uuid) && !JSON.stringify(note).includes("parola@"));
  }
  // Veritabanı yalnız değişken içeriyi gösterdiğinde ve yalnız o kimliklerle aranır.
  const asked = [];
  const deps = { countManaged: async () => 0, getApplication: async () => ({}), listStorages: async () => ({}), listScheduledTasks: async () => [], listOwnDatabases: async (...args) => { asked.push(args); return []; } };
  await readReadinessInput("owner", base, { ...deps, listEnvs: async () => envs });
  await readReadinessInput("owner", base, { ...deps, listEnvs: async () => envs.slice(3) });
  assert.deepEqual(asked, [["owner", base, [uuid]]]);
}

// Uyarılar.
for (const [code, over] of [
  ["NIXPACKS_CONVERTED", { app: { build_pack: "nixpacks" } }],
  ["STATIC_MAY_BUILD", { app: { build_pack: "static" } }],
  ["STATIC_NGINX_CONFIG", { app: { build_pack: "railpack", is_static: true, ports_exposes: "80", custom_nginx_configuration: "c2VydmVyIHt9" } }],
  ["DOCKERFILE_BUILD_VARS", { envs: [{ key: "NEXT_PUBLIC_X", value: "gizli", is_buildtime: true }, { key: "DEPLOYVERA_PHP_VERSION", value: "8", is_buildtime: true }] }],
  ["ENV_SKIPPED", { envs: [{ key: "bad key", value: "gizli" }, { key: "PORT", value: "3000" }] }],
  ["ENV_SKIPPED", { envs: [{ key: "PORT", value: "80" }] }],
  ["HEALTH_CHECK_SIMPLIFIED", { app: app({ health_check_enabled: true, health_check_return_code: 204 }) }],
  ["HEALTH_CHECK_SIMPLIFIED", { app: app({ health_check_enabled: true, health_check_port: "9000" }) }],
  ["EXPOSED_PORTS_DIFFER", { app: app({ ports_exposes: "8080" }) }],
  ["EXPOSED_PORTS_DIFFER", { app: app({ ports_exposes: "3000,9000" }) }],
  ["CUSTOM_LABELS", { app: app({ custom_labels: Buffer.from("traefik.enable=true\nmy.token=gizli").toString("base64") }) }],
  ["CUSTOM_LABELS", { app: app({ settings: { is_container_label_readonly_enabled: false } }) }],
  ["WATCH_PATHS", { app: app({ watch_paths: "src/**" }) }],
  ["WWW_REDIRECT", { app: app({ redirect: "non-www" }) }],
  ["COMMIT_PINNED", { app: app({ git_commit_sha: "a".repeat(40) }) }],
  ["NETWORK_ALIASES", { app: app({ custom_network_aliases: "api" }) }],
  ["EXTRA_DOMAINS", { app: app({ fqdn: "https://example.com,https://other.example.net" }) }],
]) {
  assert.deepEqual(warned(over), [code], code);
  assert.ok(!JSON.stringify(readinessWarnings({ deployment: base, ...over })).includes("gizli"), code);
}
assert.equal(engineExtras({ deployment: base, app: app({ health_check_enabled: true, health_check_start_period: 30, health_check_retries: 10, health_check_interval: 10 }) }).body.healthTimeoutSeconds, 130);
// Derleme komutları yalnız Railpack'e gider; Dockerfile projesinde Coolify da kullanmaz.
assert.deepEqual(engineExtras({ deployment: base, app: app({ build_command: "x", start_command: "y" }) }).vars, {});
assert.deepEqual(Object.keys(engineExtras({ deployment: base, app: { build_pack: "railpack", build_command: "x", start_command: "y" } }).vars), ["RAILPACK_BUILD_CMD", "RAILPACK_START_CMD"]);
// Motorun derlemede reddettiği ad yalnız çalışma zamanına yazılır (yoksa PUT bütünüyle 400 döner).
assert.deepEqual(envForEngine([{ key: "SHELL", value: "/bin/sh", is_buildtime: true }]).vars, { SHELL: { value: "/bin/sh", scope: "runtime" } });

// Rapor: sınırlı eşzamanlılık, kısmi sonuç, tek dağıtım hatası raporu düşürmez, sır yok, yazma yok, önbellek.
{
  const rows = Array.from({ length: 5 }, (_, i) => ({ id: `d${i}`, name: `P${i}`, user_id: "owner" }));
  const live = { d1: { managed: 1 }, d2: { runtime: "ENGINE" }, d4: { kind: "SERVICE" } };
  let active = 0; let peak = 0; let reads = 0; let clock = 0; let listed = 0; let release;
  const read = (value) => async (uuid) => {
    reads += 1; active += 1; peak = Math.max(peak, active);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
    if (uuid === "app-d3") throw Object.assign(new Error("token=gizli"), { status: 502 });
    assert.notEqual(uuid, "app-d2", "motordaki proje için Coolify okunmaz"); assert.notEqual(uuid, "app-d4", "compose hizmeti uygulama uçlarından okunmaz");
    return value;
  };
  const report = makeReadinessReport({
    list: async () => { listed += 1; return rows; }, batch: 2, sleep: () => new Promise((resolve) => { release = resolve; }), now: () => clock,
    deps: { // setRuntime ve client yok: rapor yazmaya kalkarsa test düşer
      findDeployment: async (_, id) => ({ ...base, id: `${id}000000000000`, runtime: live[id]?.runtime ?? "COOLIFY", coolify_app_uuid: `app-${id}`, coolify_resource_kind: live[id]?.kind ?? "APPLICATION" }),
      countManaged: async (_, id) => live[id.slice(0, 2)]?.managed ?? 0,
      getApplication: read(app({})), listStorages: read({ persistent_storages: [] }), listScheduledTasks: read([]), listEnvs: read([{ key: "A", value: "gizli" }]),
    },
  });
  const tick = async (test) => { while (!test()) await new Promise((resolve) => setImmediate(resolve)); };
  const warn = console.warn; const logs = []; console.warn = (line) => logs.push(line);
  const first = await report();
  assert.deepEqual([first.complete, first.refreshing, first.totals.checked, first.totals.total], [false, true, 0, 5]);
  await tick(() => release); const partial = await report();
  assert.deepEqual([partial.complete, partial.totals.checked, listed], [false, 2, 1], "süren tarama ikinci kez başlatılmaz");
  for (let i = 0; i < 2; i += 1) { const go = release; release = null; go(); if (i === 0) await tick(() => release); }
  let full; do { await new Promise((resolve) => setImmediate(resolve)); full = await report(); } while (full.refreshing);
  console.warn = warn;
  assert.deepEqual(full.totals, { total: 5, checked: 5, onEngine: 1, ready: 1, blocked: 3 });
  assert.deepEqual(full.deployments.map((d) => [d.id, d.runtime, d.blockers.map((b) => b.code)]), [
    ["d0", "COOLIFY", []], ["d1", "COOLIFY", ["MANAGED_DATABASE_ATTACHED"]], ["d2", "ENGINE", []], ["d3", null, ["CHECK_FAILED"]], ["d4", "COOLIFY", ["COMPOSE_BUILD_PACK"]],
  ]);
  assert.ok(peak <= 8 && reads === 12, `eşzamanlı ${peak}, okuma ${reads}`);
  assert.ok(!JSON.stringify([full, logs]).includes("gizli"));
  await report(); assert.equal(listed, 1, "10 dakika önbellek");
  clock = 600_001;
  const stale = await report();
  assert.deepEqual([listed, stale.refreshing, stale.complete], [2, true, true], "yenilenirken eski tam sonuç döner");
}
{ // liste okunamazsa hata çağırana gider, sonraki çağrı yeniden dener
  let fail = true;
  const report = makeReadinessReport({ list: async () => { if (fail) throw new Error("db"); return []; }, deps: {} });
  await assert.rejects(report(), /db/); fail = false;
  assert.equal((await report()).complete, true);
}

// Uç: komşu yönetici okuma uçlarıyla aynı koruma, denetim kaydı, önbelleksiz yanıt.
const index = appSource;
const route = index.slice(index.indexOf('router.get("/admin/runtime-readiness"')).slice(0, 700);
assert.match(route, /^router\.get\("\/admin\/runtime-readiness", admin\.requireAdminRead,/);
assert.match(route, /admin\.logAdmin\(req, "RUNTIME_READINESS_VIEW"/);
assert.match(index, /volumesCopied: req\.body\.volumesCopied === true/);
console.log("PASS: runtime readiness maps static/volumes/tasks/commands, names every gap, bounded read-only report without secrets");
