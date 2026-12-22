import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import {
  archiveLog, buildExportManifest, chainHash, chainKeyFor, formatBuildLog, getArchiveEntry, listArchive,
  logArchiveConfig, occurredMicros, prepareArchiveEntry, purgeExpired, redactForArchive, sha256Hex,
  verifyChain, verifyChainSlice,
} from "./log-archive.js";
import {
  adminActionIsLifecycle, captureAdminLifecycle, captureBeforeRemoval, captureDeploymentEvent, captureLifecycle,
  captureLifecycleFromRequest, captureRuntimeSnapshot, captureTerminalBuilds, lifecycleFromRequest,
  resetLogArchiveCaptureState,
} from "./log-archive-capture.js";
import { runLogArchivePurge } from "./log-archive-retention.js";
import { LogArchiveRequestError, exportBundle, listForAdmin, parseArchiveFilters } from "./log-archive-admin.js";

const DEP = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

// In-memory stand-in for the SECURITY DEFINER functions (the real ones are proven in log-archive.db-check.mjs).
function fakeDb() {
  const rows = [];
  let seq = 0;
  const calls = [];
  const db = async (strings, ...v) => {
    const text = strings.join("?");
    calls.push(text);
    if (text.includes("log_archive_append")) {
      const [deploymentId, userId, kind, source, buildRef, occurredAt, byteSize, truncated, gzip, contentSha] = v;
      const existing = deploymentId && buildRef && rows.find((r) => r.deployment_id === deploymentId && r.kind === kind && r.build_ref === buildRef);
      if (existing) return [{ entry_id: existing.id, inserted: false, chain_sha256: existing.chain_sha256 }];
      const chainKey = chainKeyFor({ deploymentId, userId });
      const prev = [...rows].reverse().find((r) => r.chain_key === chainKey)?.chain_sha256 ?? null;
      const occurredUs = occurredMicros(occurredAt);
      const chain = chainHash({ prev, contentSha256: contentSha, chainKey, kind, source, buildRef, occurredUs, byteSize, truncated, userId, deploymentId });
      const row = {
        id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`, seq, chain_key: chainKey, deployment_id: deploymentId,
        user_id: userId, kind, source, build_ref: buildRef, occurred_at: new Date(occurredAt), occurred_us: occurredUs,
        byte_size: byteSize, truncated, content_gzip: gzip, content_sha256: contentSha, prev_sha256: prev, chain_sha256: chain,
        created_at: new Date(), expires_at: new Date(Date.now() + 365 * 864e5),
      };
      rows.push(row);
      return [{ entry_id: row.id, inserted: true, chain_sha256: chain }];
    }
    if (text.includes("admin_log_archive_chain")) {
      const [key, after, limit] = v;
      return rows.filter((r) => r.chain_key === key && r.seq > after).slice(0, limit);
    }
    if (text.includes("admin_log_archive_list")) {
      const [deploymentId, userId, kind, , , limit, offset] = v;
      return rows.filter((r) => (!deploymentId || r.deployment_id === deploymentId) && (!userId || r.user_id === userId) && (!kind || r.kind === kind))
        .slice(offset, offset + limit).map((r) => ({ ...r, gzip_size: r.content_gzip.length }));
    }
    if (text.includes("admin_log_archive_get")) return rows.filter((r) => r.id === v[0]);
    if (text.includes("purge_expired_log_archive")) return [{ purge_expired_log_archive: 7 }];
    throw new Error(`unexpected SQL: ${text}`);
  };
  return { db, rows, calls };
}

// ---------------------------------------------------------------- saf yardımcılar
assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
assert.equal(chainKeyFor({ deploymentId: DEP, userId: USER }), `deployment:${DEP}`);
assert.equal(chainKeyFor({ userId: USER }), `user:${USER}`);
assert.equal(chainKeyFor({}), "global");

const baseHash = {
  prev: null, contentSha256: sha256Hex("x"), chainKey: "global", kind: "BUILD", source: "s", buildRef: null,
  occurredUs: 1_700_000_000_000_000, byteSize: 1, truncated: false, userId: null, deploymentId: null,
};
const hashes = new Set([
  chainHash(baseHash), chainHash({ ...baseHash, prev: sha256Hex("p") }), chainHash({ ...baseHash, source: "t" }),
  chainHash({ ...baseHash, byteSize: 2 }), chainHash({ ...baseHash, truncated: true }), chainHash({ ...baseHash, buildRef: "b" }),
  chainHash({ ...baseHash, occurredUs: baseHash.occurredUs + 1000 }), chainHash({ ...baseHash, userId: USER }),
]);
assert.equal(hashes.size, 8, "every chained field must change the hash");

// Sırlar arşive girmeden maskelenir (ortak sanitizer + arşive özgü ek maskeler).
const secretLog = [
  "docker run -e DATABASE_URL=postgres://app:hunter2@db:5432/x -e PLAIN=value -e API_TOKEN=abc123 img",
  "git clone https://oauth2:ghp_secret@github.com/o/r.git",
  "mysql://root:toor@10.0.0.2/db  Authorization: Bearer abc.def.ghi",
  "GET /cb?token=qwe987&page=2 password: 'p4ss w0rd' {\"secret\": \"s3cr3t\"}",
].join("\n");
const redacted = redactForArchive(secretLog);
for (const leaked of ["hunter2", "value", "abc123", "ghp_secret", "toor", "abc.def.ghi", "qwe987", "p4ss", "s3cr3t"]) {
  assert.ok(!redacted.includes(leaked), `leaked ${leaked}: ${redacted}`);
}
assert.match(redacted, /-e DATABASE_URL=\[REDACTED\]/);
assert.match(redacted, /page=2/, "hassas olmayan değerler korunur");

// Coolify kaydı: JSON dizisi -> zaman damgalı satırlar; düz metin olduğu gibi.
const coolifyLog = JSON.stringify([
  { output: "Starting deployment", timestamp: "2026-11-12T10:00:00Z" },
  { output: "\u001b[0m done  ", timestamp: "2026-11-12T10:00:05Z" },
]);
assert.match(formatBuildLog(coolifyLog), /^\[2026-11-12T10:00:00Z\] Starting deployment\n\[2026-11-12T10:00:05Z\]/);
assert.equal(formatBuildLog("duz metin"), "duz metin");
assert.equal(formatBuildLog(null), "");

// Hazırlama: hash + gzip tutarlı; 5 MB sınırı (burada küçük sınırla) kesip işaretler.
const small = prepareArchiveEntry("merhaba dunya");
assert.equal(small.truncated, false);
assert.equal(gunzipSync(small.gzip).toString(), small.text);
assert.equal(sha256Hex(small.text), small.sha256);
assert.equal(small.byteSize, Buffer.byteLength(small.text));
const noisy = Array.from({ length: 60_000 }, (_, i) => `satir ${i} ${crypto.randomUUID()}`).join("\n");
const capped = prepareArchiveEntry(`BASLANGIC\n${noisy}\nSON-HATA`, { maxGzipBytes: 200_000 });
assert.equal(capped.truncated, true);
assert.ok(capped.gzip.length <= 200_000, `gzip ${capped.gzip.length}`);
assert.match(capped.text, /DeployVera arsivi: \d+ bayt kesildi/);
assert.ok(capped.text.startsWith("BASLANGIC") && capped.text.endsWith("SON-HATA"), "baş ve son korunmalı");
assert.equal(sha256Hex(capped.text), capped.sha256);

// Zincir dilimi doğrulama: temiz, içerik/metadata/silme/uç.
function chainOf(count) {
  const rows = [];
  let prev = "a".repeat(64);
  for (let i = 0; i < count; i += 1) {
    const content = `kayit ${i}`;
    const row = {
      id: `row-${i}`, seq: i + 1, chain_key: `deployment:${DEP}`, deployment_id: DEP, user_id: USER, kind: "LIFECYCLE",
      source: "http", build_ref: null, occurred_us: 1_700_000_000_000_000 + i * 1000, byte_size: Buffer.byteLength(content),
      truncated: false, content, content_sha256: sha256Hex(content), prev_sha256: prev,
    };
    row.chain_sha256 = chainHash({
      prev, contentSha256: row.content_sha256, chainKey: row.chain_key, kind: row.kind, source: row.source, buildRef: null,
      occurredUs: row.occurred_us, byteSize: row.byte_size, truncated: false, userId: USER, deploymentId: DEP,
    });
    prev = row.chain_sha256;
    rows.push(row);
  }
  return rows;
}
const slice = chainOf(4);
const ok = verifyChainSlice(slice);
assert.equal(ok.ok, true);
assert.equal(ok.headChainSha256, slice[3].chain_sha256);
assert.equal(ok.anchorPrevSha256, "a".repeat(64), "ilk satırın prev değeri çapa");
assert.equal(verifyChainSlice([]).ok, true);
assert.equal(verifyChainSlice(slice.slice(1), { expectedPrev: slice[0].chain_sha256 }).ok, true, "sayfalı doğrulama");
assert.equal(verifyChainSlice(slice.slice(2), { expectedPrev: slice[0].chain_sha256 }).reason, "PREV_LINK_MISMATCH");
assert.equal(verifyChainSlice(slice.map((r, i) => (i === 2 ? { ...r, content: "sahte" } : r))).reason, "CONTENT_HASH_MISMATCH");
assert.equal(verifyChainSlice(slice.map((r, i) => (i === 2 ? { ...r, source: "sahte" } : r))).reason, "CHAIN_HASH_MISMATCH");
assert.equal(verifyChainSlice(slice.map((r, i) => (i === 2 ? { ...r, user_id: null } : r))).reason, "CHAIN_HASH_MISMATCH");
const deleted = verifyChainSlice([slice[0], slice[2], slice[3]]);
assert.deepEqual([deleted.ok, deleted.reason, deleted.brokenAt], [false, "PREV_LINK_MISMATCH", 1]);
assert.equal(verifyChainSlice([slice[1], slice[0]]).ok, false, "yer değiştirme");

assert.deepEqual(logArchiveConfig({}), { enabled: true, purgeEnabled: false, retentionDays: 365 });
assert.equal(logArchiveConfig({ LOG_ARCHIVE_ENABLED: "false" }).enabled, false);
assert.equal(logArchiveConfig({ LOG_ARCHIVE_PURGE_ENABLED: "true" }).purgeEnabled, true);
assert.equal(logArchiveConfig({ LOG_ARCHIVE_RETENTION_DAYS: "30" }).retentionDays, 365, "1 yılın altına inilmez");
assert.equal(logArchiveConfig({ LOG_ARCHIVE_RETENTION_DAYS: "730" }).retentionDays, 730);
console.log("✓ pure helpers: hashing, redaction, truncation and chain verification");

// ------------------------------------------------------- DB fonksiyonları (sahte)
{
  const { db } = fakeDb();
  const a = await archiveLog({ deploymentId: DEP, userId: USER, kind: "BUILD", source: "coolify", buildRef: "build-aaa", text: "log -e TOKEN=zzz", db });
  const again = await archiveLog({ deploymentId: DEP, userId: USER, kind: "BUILD", source: "coolify", buildRef: "build-aaa", text: "farkli", db });
  assert.equal(a.inserted, true);
  assert.equal(again.inserted, false);
  await archiveLog({ deploymentId: DEP, userId: USER, kind: "LIFECYCLE", source: "http", text: '{"action":"STOP"}', db });
  await assert.rejects(archiveLog({ deploymentId: DEP, kind: "BOGUS", source: "x", text: "x", db }), /INVALID_LOG_ARCHIVE_KIND/);
  const entry = await getArchiveEntry((await listArchive({ deploymentId: DEP }, { db }))[0].id, { db });
  assert.equal(entry.contentVerified, true);
  assert.ok(!entry.content.includes("zzz"), "içerik maskelenmiş saklanır");
  assert.equal(await getArchiveEntry("00000000-0000-4000-8000-0000000000ff", { db }), null);
  const verification = await verifyChain({ deploymentId: DEP }, { db });
  assert.equal(verification.ok, true);
  assert.equal(verification.checked, 2);
  assert.equal(await purgeExpired({ db }), 7);
  console.log("✓ archiveLog/list/get/verifyChain/purge against the SQL contract");
}

// Sayfalı doğrulama (20'lik sayfa sınırının ötesi) ve bozulma tespiti.
{
  const { db, rows } = fakeDb();
  for (let i = 0; i < 45; i += 1) {
    await archiveLog({ deploymentId: DEP, userId: USER, kind: "LIFECYCLE", source: "http", text: `olay ${i}`, db });
  }
  const clean = await verifyChain({ deploymentId: DEP }, { db });
  assert.deepEqual([clean.ok, clean.checked], [true, 45]);
  rows[30].source = "sahte";
  const broken = await verifyChain({ deploymentId: DEP }, { db });
  assert.equal(broken.ok, false);
  assert.equal(broken.reason, "CHAIN_HASH_MISMATCH");
  assert.equal(broken.brokenId, rows[30].id);
  rows[30].source = "http";
  rows.splice(22, 1);
  assert.equal((await verifyChain({ deploymentId: DEP }, { db })).reason, "PREV_LINK_MISMATCH");
  console.log("✓ paged chain verification detects edits and deletions across pages");
}

// ----------------------------------------------------------------- yakalama
{
  resetLogArchiveCaptureState();
  const { db, rows } = fakeDb();
  const archive = (input) => archiveLog({ ...input, db });
  const fetched = [];
  const deps = {
    list: (filters) => listArchive(filters, { db }),
    archive,
    fetchBuild: async (ref) => { fetched.push(ref); return { status: "finished", commit: "abc1234", finished_at: "2026-11-12T10:01:00Z", logs: JSON.stringify([{ output: "build ok -e SECRET=1", timestamp: "2026-11-12T10:00:30Z" }]) }; },
  };
  const deployment = { id: DEP, user_id: USER, coolify_resource_kind: "APPLICATION", coolify_app_uuid: "app-uuid" };
  const builds = [
    { deployment_uuid: "build-running", status: "in_progress" },
    { deployment_uuid: "build-done-1", status: "finished" },
    { deployment_uuid: "build-fail-2", status: "failed" },
    { deployment_uuid: "bad id!", status: "finished" },
  ];
  assert.equal(await captureTerminalBuilds(deployment, builds, { deps }), 2);
  assert.deepEqual(fetched.sort(), ["build-done-1", "build-fail-2"], "yalnız bitmiş ve geçerli kimlikli denemeler");
  assert.equal(await captureTerminalBuilds(deployment, builds, { deps }), 0, "ikinci sync tekrar çekmez");
  assert.equal(fetched.length, 2);
  const text = gunzipSync(rows[0].content_gzip).toString();
  assert.match(text, /^# DeployVera derleme arsivi/);
  assert.match(text, /build_ref=build-done-1 status=finished/);
  assert.match(text, /\[2026-11-12T10:00:30Z\] build ok -e SECRET=\[REDACTED\]/);

  // Yeniden başlatma: bellek sıfırlanır, DB'den okunan kayıtlar yeniden çekilmez.
  resetLogArchiveCaptureState();
  fetched.length = 0;
  assert.equal(await captureTerminalBuilds(deployment, builds, { deps }), 0);
  assert.equal(fetched.length, 0, "arşivlenmiş denemeler Coolify'dan yeniden istenmez");

  // Hata: fırlatmaz, geri çekilir, sonra yeniden dener.
  resetLogArchiveCaptureState();
  const failing = { ...deps, list: async () => [], fetchBuild: async () => { throw new Error("coolify down"); } };
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    assert.equal(await captureTerminalBuilds({ ...deployment, id: USER }, builds, { deps: failing }), 0);
    assert.equal(await captureTerminalBuilds({ ...deployment, id: USER }, builds, { deps: failing }), 0);
  } finally { console.warn = originalWarn; }
  assert.equal(warnings.filter((w) => w.includes("derleme arşivlenemedi")).length, 2, "iki denemenin her biri bir kez loglanır, ikinci sync geri çekilmede atlanır");

  // Kapalıyken / SERVICE türünde hiçbir şey yapmaz.
  assert.equal(await captureTerminalBuilds(deployment, builds, { deps, config: { enabled: false } }), 0);
  assert.equal(await captureTerminalBuilds({ ...deployment, coolify_resource_kind: "SERVICE" }, builds, { deps }), 0);
  console.log("✓ terminal build capture is idempotent, bounded and never throws");
}

{
  resetLogArchiveCaptureState();
  const { db, rows } = fakeDb();
  const archive = (input) => archiveLog({ ...input, db });
  const deployment = { id: DEP, user_id: USER, coolify_resource_kind: "APPLICATION", coolify_app_uuid: "app-uuid" };
  const deps = { archive, fetchLogs: async (kind, uuid, lines) => ({ logs: `kind=${kind} uuid=${uuid} lines=${lines}\nGET / 200 token=abc` }) };
  const start = Date.now();
  assert.equal(await captureRuntimeSnapshot(deployment, "pre-stop", { deps, now: start, waitMs: 1000 }), true);
  assert.equal(await captureRuntimeSnapshot(deployment, "pre-stop", { deps, now: start + 1000 }), false, "2 dakika içinde ikinci görüntü alınmaz");
  assert.equal(await captureRuntimeSnapshot(deployment, "pre-stop", { deps, now: start + 130_000 }), true);
  const body = gunzipSync(rows[0].content_gzip).toString();
  assert.match(body, /lines=2000/);
  assert.ok(!body.includes("abc"), "çalışma anı logu da maskelenir");
  assert.equal(rows[0].kind, "RUNTIME_SNAPSHOT");
  // Yavaş Coolify: bekleme sınırı çağırani tutmaz.
  resetLogArchiveCaptureState();
  const slow = { archive, fetchLogs: () => new Promise(() => {}) };
  const t0 = Date.now();
  assert.equal(await captureRuntimeSnapshot(deployment, "pre-stop", { deps: slow, waitMs: 50 }), false);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(await captureRuntimeSnapshot(deployment, "pre-stop", { deps, config: { enabled: false } }), false);

  // Silme öncesi: görüntü + 25'e kadar geçmiş deneme; hata silmeyi bozmaz.
  const calls = [];
  const done = await captureBeforeRemoval(deployment, {
    deps: { listBuilds: async (uuid) => { calls.push(uuid); return { deployments: [{ deployment_uuid: "build-zzzzz1", status: "finished" }] }; } },
    capture: { snapshot: async (...args) => calls.push(`snapshot:${args[1]}`), builds: async (_d, list, options) => calls.push(`builds:${list.length}:${options.scan}`) },
  });
  assert.equal(done, true);
  assert.deepEqual(calls, ["snapshot:pre-delete", "app-uuid", "builds:1:25"]);
  const originalWarn = console.warn; console.warn = () => {};
  try {
    assert.equal(await captureBeforeRemoval(deployment, { deps: { listBuilds: async () => { throw new Error("x"); } }, capture: { snapshot: async () => {}, builds: async () => {} } }), false);
  } finally { console.warn = originalWarn; }
  console.log("✓ runtime snapshots are throttled, masked and time-boxed");
}

// ------------------------------------------------------------ yaşam döngüsü
{
  const cases = [
    ["POST", `/deployments/${DEP}/deploy`, null, "DEPLOY"],
    ["POST", `/deployments/${DEP}/deploy`, { force: true }, "REDEPLOY"],
    ["POST", `/deployments/${DEP}/stop`, null, "STOP"],
    ["POST", `/deployments/${DEP}/start`, null, "START"],
    ["POST", `/deployments/${DEP}/restart`, null, "RESTART"],
    ["DELETE", `/deployments/${DEP}`, null, "DEPLOYMENT_DELETE"],
    ["PATCH", `/deployments/${DEP}/build-settings`, { installCommand: "npm ci" }, "SETTINGS_CHANGE"],
    ["PATCH", `/deployments/${DEP}`, null, "SETTINGS_CHANGE"],
    ["PUT", `/deployments/${DEP}/client-ip-mode`, null, "SETTINGS_CHANGE"],
    ["POST", `/deployments/${DEP}/envs`, { key: "A", value: "SECRET" }, "ENV_CHANGE"],
    ["POST", `/deployments/${DEP}/builds/build-1/rollback`, null, "ROLLBACK"],
    ["POST", `/deployments/${DEP}/repository-commits/abc123/deploy`, null, "COMMIT_DEPLOY"],
    ["DELETE", `/services/${USER}`, null, "SERVICE_DELETE"],
    ["POST", `/services/${USER}/deployments`, null, "DEPLOYMENT_CREATE"],
  ];
  for (const [method, path, body, action] of cases) {
    const parsed = lifecycleFromRequest(method, path, body);
    assert.equal(parsed?.action, action, `${method} ${path}`);
  }
  assert.equal(lifecycleFromRequest("POST", `/deployments/${DEP}/deploy`, null).deploymentId, DEP);
  assert.equal(lifecycleFromRequest("DELETE", `/services/${USER}`, null).deploymentId, null);
  for (const [method, path] of [["GET", `/deployments/${DEP}`], ["POST", `/deployments/${DEP}/sync`], ["POST", `/deployments/${DEP}/workspace`], ["POST", "/login"], ["POST", `/tickets`]]) {
    assert.equal(lifecycleFromRequest(method, path), null, `${method} ${path}`);
  }

  const { db, rows } = fakeDb();
  const options = { deps: { archive: (input) => archiveLog({ ...input, db }) } };
  const req = {
    method: "POST", body: { force: true, password: "must-not-be-copied" }, user: { id: USER, email: "ada@example.test", role: "user" },
    resourceOwnerId: "33333333-3333-4333-8333-333333333333", headers: { "user-agent": "Mozilla/5.0 test" },
  };
  assert.equal(await captureLifecycleFromRequest(req, 200, `/deployments/${DEP}/deploy`, "203.0.113.9", options), true);
  const json = JSON.parse(gunzipSync(rows[0].content_gzip).toString());
  assert.deepEqual(
    [json.action, json.result, json.httpStatus, json.actor.email, json.actor.role, json.ip, json.userAgent, json.ownerUserId, json.target.id],
    ["REDEPLOY", "SUCCESS", 200, "ada@example.test", "user", "203.0.113.9", "Mozilla/5.0 test", "33333333-3333-4333-8333-333333333333", DEP],
  );
  assert.ok(!JSON.stringify(json).includes("must-not-be-copied"), "gövde değerleri kopyalanmaz");
  assert.equal(rows[0].user_id, "33333333-3333-4333-8333-333333333333", "user_id = kaynak sahibi");
  assert.equal(await captureLifecycleFromRequest({ ...req, user: undefined }, 200, `/deployments/${DEP}/deploy`, "x", options), false);
  assert.equal(await captureLifecycleFromRequest(req, 500, `/deployments/${DEP}/stop`, "203.0.113.9", options), true);
  assert.equal(JSON.parse(gunzipSync(rows[1].content_gzip).toString()).result, "FAILED");
  // Bulgu A: başarısız istek (404/429/5xx) başkasının dağıtım zincirine yazılamaz; aktörün kendi zincirine düşer.
  assert.equal(rows[0].deployment_id, DEP, "çözülmüş sahip + başarı: dağıtım zinciri");
  assert.equal(rows[1].deployment_id ?? null, null, "başarısız istek dağıtım zincirine yazılmaz");
  assert.equal(rows[1].user_id, USER, "başarısız istek aktörün kendi zincirinde");
  const VICTIM = "99999999-9999-4999-8999-999999999999";
  const A = fakeDb(); const optA = { deps: { archive: (input) => archiveLog({ ...input, db: A.db }) } }; const arows = A.rows;
  const before = arows.length;
  const unresolved = { method: "POST", body: {}, user: { id: USER, email: "evil@example.test", role: "user" }, headers: {} };
  assert.equal(await captureLifecycleFromRequest(unresolved, 404, `/deployments/${VICTIM}/stop`, "x", optA), true);
  assert.equal(arows[before].deployment_id ?? null, null, "sahiplik çözülmemiş: dağıtım zinciri yok");
  assert.equal(arows[before].user_id, USER);
  assert.ok(!arows.some((r) => r.deployment_id === VICTIM && r.id !== undefined && r.chain_key === `deployment:${VICTIM}`), "kurban zincirine kayıt eklenmedi");
  // Çözülmüş ama başarısız (örn. 429) da dağıtım zincirine yazılmaz.
  assert.equal(await captureLifecycleFromRequest({ ...req }, 429, `/deployments/${DEP}/stop`, "x", optA), true);
  assert.equal(arows[arows.length - 1].deployment_id ?? null, null);
  // Büyük/küçük harf ve çift eğik çizgi varyantları aynı kurala tabi.
  assert.equal(lifecycleFromRequest("POST", `/Deployments/${DEP}/STOP`)?.action, "STOP");
  assert.equal(lifecycleFromRequest("POST", `//deployments//${DEP}/stop`)?.action, "STOP");

  // Yönetici: yalnız dağıtım/hizmet/hesap durumu değiştirenler; okumalar ve diğerleri hariç.
  assert.equal(adminActionIsLifecycle("DEPLOYMENT_BUILD_SETTINGS_UPDATE", "deployment"), true);
  assert.equal(adminActionIsLifecycle("DEPLOYMENT_LOG_VIEW", "deployment"), false);
  assert.equal(adminActionIsLifecycle("SERVICE_STATUS", "service"), true);
  assert.equal(adminActionIsLifecycle("USER_STATUS", "user"), true);
  assert.equal(adminActionIsLifecycle("INVOICE_REFUND", "invoice"), false);
  assert.equal(adminActionIsLifecycle("DEPLOYMENT_CUSTOMER_EMAIL", "deployment"), false);
  assert.equal(adminActionIsLifecycle("LOG_ARCHIVE_LIST", "log_archive"), false);
  const adminReq = { admin: { id: USER, email: "admin@example.test" }, headers: { "user-agent": "admin-ui" } };
  assert.equal(await captureAdminLifecycle(adminReq, "DEPLOYMENT_BUILD_SETTINGS_UPDATE", { targetType: "deployment", targetId: DEP, detail: { userId: USER, redeploy: true, nested: { a: 1 } } }, "198.51.100.7", options), true);
  const adminRow = JSON.parse(gunzipSync(rows[2].content_gzip).toString());
  assert.deepEqual([adminRow.source, adminRow.actor.role, adminRow.ip, adminRow.detail], ["admin", "admin", "198.51.100.7", { userId: USER, redeploy: true }]);
  // Hesap durumu: sahip = hedef hesap (yönetici değil); sahibi bilinmeyen hizmet işlemi 'global' zincire gider.
  assert.equal(await captureAdminLifecycle(adminReq, "USER_STATUS", { targetType: "user", targetId: "55555555-5555-4555-8555-555555555555", detail: { status: "SUSPENDED" } }, "198.51.100.7", options), true);
  assert.equal(rows[3].user_id, "55555555-5555-4555-8555-555555555555");
  assert.equal(await captureAdminLifecycle(adminReq, "SERVICE_STATUS", { targetType: "service", targetId: "abc", detail: { status: "SUSPENDED" } }, "198.51.100.7", options), true);
  assert.equal(rows[4].user_id, null);
  assert.equal(rows[4].chain_key, "global");
  assert.equal(await captureAdminLifecycle(adminReq, "DEPLOYMENT_LOG_VIEW", { targetType: "deployment", targetId: DEP }, "x", options), false);
  assert.equal(await captureAdminLifecycle({ headers: {} }, "SERVICE_STATUS", { targetType: "service", targetId: DEP }, "x", options), false);

  // Motor olayı: idempotent (olay kimliği), IP yok.
  const event = { id: "evt-1", action: "STOP", status: "FINISHED", detail: "Gitea push abc1234", created_at: new Date() };
  assert.equal(await captureDeploymentEvent(USER, DEP, event, options), true);
  assert.equal(await captureDeploymentEvent(USER, DEP, event, options), true);
  assert.equal(rows.filter((row) => row.build_ref === "event:evt-1").length, 1, "aynı olay iki kez yazılmaz");

  // Hata isteği/hizmeti asla bozmaz.
  const originalWarn = console.warn; console.warn = () => {};
  try {
    assert.equal(await captureLifecycle({ action: "X", source: "http" }, { deps: { archive: async () => { throw new Error("db down"); } } }), false);
  } finally { console.warn = originalWarn; }
  assert.equal(await captureLifecycle({ action: "X", source: "http" }, { config: { enabled: false }, deps: { archive: async () => assert.fail("kapalıyken yazılmaz") } }), false);
  console.log("✓ lifecycle capture records actor, IP and result without copying bodies");
}

// ------------------------------------------------------------ saklama işi
{
  assert.deepEqual(await runLogArchivePurge({ config: { purgeEnabled: false }, purge: async () => assert.fail("kapalı") }), { skipped: true, deleted: 0 });
  assert.deepEqual(await runLogArchivePurge({ config: { purgeEnabled: true }, purge: async () => 3 }), { skipped: false, deleted: 3 });
  const calls = [];
  const { db } = { db: async () => { calls.push(1); return [{ purge_expired_log_archive: calls.length < 3 ? 2000 : 5 }]; } };
  assert.equal(await purgeExpired({ db }), 4005, "2000'lik partiler sıfıra inene kadar tekrarlanır");
  console.log("✓ retention job honours its kill switch and loops in batches");
}

// ------------------------------------------------------------ yönetici ucu mantığı
{
  const ok = parseArchiveFilters({ deploymentId: DEP, kind: "build", from: "2026-01-01", to: "2026-12-31" });
  assert.equal(ok.kind, "BUILD");
  assert.equal(ok.from instanceof Date, true);
  for (const bad of [{ deploymentId: "x" }, { userId: "1; DROP TABLE" }, { kind: "ALL" }, { from: "yok" }, { from: "2026-02-01", to: "2026-01-01" }]) {
    assert.throws(() => parseArchiveFilters(bad), (error) => error instanceof LogArchiveRequestError && error.code === "LOG_ARCHIVE_FILTER_INVALID", JSON.stringify(bad));
  }
  const { db } = fakeDb();
  for (let i = 0; i < 5; i += 1) {
    await archiveLog({ deploymentId: DEP, userId: USER, kind: i % 2 ? "LIFECYCLE" : "BUILD", source: "x", buildRef: i % 2 ? null : `b-${i}000`, text: `kayit ${i} secret=${"x".repeat(i)}`, db });
  }
  await archiveLog({ deploymentId: "44444444-4444-4444-8444-444444444444", userId: USER, kind: "BUILD", source: "x", buildRef: "other-1", text: "baska", db });
  const page = await listForAdmin(parseArchiveFilters({ deploymentId: DEP }), { limit: 2 }, { db });
  assert.equal(page.entries.length, 2);
  assert.equal(page.hasMore, true);
  assert.ok(page.entries.every((entry) => !("content" in entry) && !("content_gzip" in entry)), "liste yalnız üst veri");

  await assert.rejects(exportBundle(parseArchiveFilters({}), { requestedBy: "a", legalReference: "x" }, { db }), /LOG_ARCHIVE_SCOPE_REQUIRED/);
  const bundle = await exportBundle(parseArchiveFilters({ deploymentId: DEP, kind: "BUILD" }), { requestedBy: "admin@example.test", legalReference: "Savcilik yazisi 2026/123" }, { db });
  assert.equal(bundle.verification.ok, true);
  assert.equal(bundle.entryCount, 3, "süzgeç manifesti daraltır");
  assert.equal(bundle.verification.chains[0].checked, 5, "doğrulama zincirin tamamında");
  assert.ok(bundle.entries.every((entry) => entry.content === undefined));
  assert.match(bundle.manifestSha256, /^[0-9a-f]{64}$/);
  const { manifestSha256, ...body } = bundle;
  assert.equal(sha256Hex(JSON.stringify(body)), manifestSha256);
  const withText = await exportBundle(parseArchiveFilters({ deploymentId: DEP }), { requestedBy: "a", legalReference: "Mahkeme karari 2026/9", includeContent: true }, { db });
  assert.equal(withText.entries.length, 5);
  assert.ok(withText.entries.every((entry) => typeof entry.content === "string"));
  assert.throws(() => buildExportManifest({ entries: [{ id: "1", seq: 1, byte_size: 50, content_gzip: Buffer.alloc(0), occurred_at: new Date() }], verification: {}, includeContent: true, maxContentBytes: 10 }), /LOG_ARCHIVE_EXPORT_TOO_LARGE/);
  const byUser = await exportBundle(parseArchiveFilters({ userId: USER }), { requestedBy: "a", legalReference: "Kullanici talebi 2026/1" }, { db });
  assert.equal(byUser.verification.chains.length, 2, "hesap kapsamı tüm zincirleri doğrular");
  console.log("✓ admin filters, listing and export manifest");

  // Denetim log-archive/user-scope-export-chain-discovery-truncation: 500'den fazla yeni satır eski zinciri gizlememeli;
  // zincir sınırı aşılırsa sessiz dilimleme yerine hata verilmeli.
  {
    const { db: bigDb } = fakeDb();
    const U2 = "55555555-5555-4555-8555-555555555555";
    const NEW_DEP = "66666666-6666-4666-8666-666666666666";
    const OLD_DEP = "77777777-7777-4777-8777-777777777777";
    for (let i = 0; i < 600; i += 1) {
      await archiveLog({ deploymentId: NEW_DEP, userId: U2, kind: "LIFECYCLE", source: "x", text: `yeni ${i}`, db: bigDb });
    }
    await archiveLog({ deploymentId: OLD_DEP, userId: U2, kind: "BUILD", source: "x", buildRef: "eski-1", text: "eski", db: bigDb });
    const exported = await exportBundle(parseArchiveFilters({ userId: U2 }), { requestedBy: "a", legalReference: "Kullanici talebi 2026/2" }, { db: bigDb });
    assert.deepEqual(exported.verification.chains.map((c) => c.chainKey).sort(), [`deployment:${NEW_DEP}`, `deployment:${OLD_DEP}`].sort(), "eski zincir de keşfedilmeli");
    assert.ok(exported.entries.some((e) => e.deploymentId === OLD_DEP), "eski BUILD satırı manifestte");

    const { db: manyDb } = fakeDb();
    const U3 = "88888888-8888-4888-8888-888888888888";
    for (let i = 0; i < 26; i += 1) {
      await archiveLog({ deploymentId: `99999999-9999-4999-8999-${String(i).padStart(12, "0")}`, userId: U3, kind: "BUILD", source: "x", buildRef: `b-${i}`, text: "k", db: manyDb });
    }
    await assert.rejects(exportBundle(parseArchiveFilters({ userId: U3 }), { requestedBy: "a", legalReference: "x" }, { db: manyDb }), (e) => e.code === "LOG_ARCHIVE_EXPORT_TOO_LARGE" && e.status === 413);
    console.log("✓ user-scope export discovers every chain and refuses instead of silently truncating");
  }
}

console.log("log-archive smoke: OK");
