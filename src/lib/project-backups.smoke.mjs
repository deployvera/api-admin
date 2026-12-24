// Proje yedekleri: bayrak, sahiplik, şifreli anlık görüntü, geri yükleme sırası ve volume isteği doğrulaması.
import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { makeProjectBackups, projectBackupsEnabled, lastFinishedCommit, SNAPSHOT_KEEP } from "./project-backups.js";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const DEP = "33333333-3333-4333-8333-333333333333";
const SHA_OLD = "a".repeat(40), SHA_NOW = "b".repeat(40);

function world({ commitDeploy = true, buildSettingsThrows = false, deployFails = false } = {}) {
  const calls = [];
  const state = {
    envs: [{ uuid: "e1", key: "A", value: "1", is_buildtime: false }, { uuid: "e2", key: "SECRET", value: "s3cr3t", is_buildtime: true }],
    builds: [{ status: "finished", commit: SHA_OLD }],
    snapshots: [],
    volumes: [{ stamp: "20261215T020000Z", volume: "abc123def456-dv-data", size_bytes: "2048" }],
    requests: [],
  };
  const deps = {
    enabled: (userId) => userId === OWNER || userId === OTHER,
    findDeployment: async (userId, id) => (userId === OWNER && id === DEP
      ? { id: DEP, name: "deneme-proje", coolify_app_uuid: "abc123def456", commit_deploy_supported: commitDeploy } : null),
    listEnv: async () => state.envs.map((e) => ({ ...e })),
    setEnvBulk: async (_u, _id, vars) => { calls.push(["setEnvBulk", vars.map((v) => v.key)]); return { saved: vars.length, skipped: [] }; },
    removeEnvVar: async (_u, _id, uuid) => { calls.push(["removeEnvVar", uuid]); },
    getBuildSettings: async () => { if (buildSettingsThrows) throw new Error("unsupported"); return { buildPack: "nixpacks", port: 3000, nodeVersion: "20" }; },
    updateBuildSettings: async (_u, _id, input) => { calls.push(["updateBuildSettings", input]); },
    deployCommit: async (_u, _id, sha) => {
      calls.push(["deployCommit", sha]);
      if (deployFails) throw Object.assign(new Error("busy"), { code: "BUILD_IN_PROGRESS" });
    },
    applyRuntimeEnvironment: async () => { calls.push(["applyRuntimeEnvironment"]); },
    listBuilds: async () => state.builds,
    encrypt: (value, ctx) => `enc:${ctx}:${Buffer.from(value).toString("base64")}`,
    decrypt: (value, ctx) => {
      const prefix = `enc:${ctx}:`;
      if (!value.startsWith(prefix)) throw new Error("bad context");
      return Buffer.from(value.slice(prefix.length), "base64").toString();
    },
    snapshots: {
      insert: async (userId, row) => {
        const saved = { id: `4444444${state.snapshots.length}-4444-4444-8444-444444444444`, user_id: userId, created_at: new Date().toISOString(), ...row };
        state.snapshots.unshift(saved); calls.push(["insert", row.kind]); return saved;
      },
      list: async (userId, id) => state.snapshots.filter((s) => s.user_id === userId && s.deployment_id === id),
      get: async (userId, id, snapId) => state.snapshots.find((s) => s.user_id === userId && s.deployment_id === id && s.id === snapId) ?? null,
      prune: async (_u, _id, kind, keep) => { calls.push(["prune", kind, keep]); },
    },
    volumes: {
      list: async (uuid) => (uuid === "abc123def456" ? state.volumes : []),
      requests: async () => state.requests,
      request: async (userId, row) => {
        if (state.requests.some((r) => r.volume === row.volume && r.status === "REQUESTED")) throw Object.assign(new Error("dup"), { code: "23505" });
        const saved = { id: "55555555-5555-4555-8555-555555555555", status: "REQUESTED", user_id: userId, ...row };
        state.requests.push(saved); return saved;
      },
    },
  };
  return { api: makeProjectBackups(deps), state, calls, deps };
}

const rejects = (promise, code) => assert.rejects(promise, (error) => { assert.equal(error.code, code); return true; });

// Bayrak: kapalıyken herkes için kapalı; kullanıcı listesi varsa yalnız listedekiler.
assert.equal(projectBackupsEnabled(OWNER, {}), false);
assert.equal(projectBackupsEnabled(OWNER, { PROJECT_BACKUPS_ENABLED: "true" }), true);
assert.equal(projectBackupsEnabled(OWNER, { PROJECT_BACKUPS_ENABLED: "true", PROJECT_BACKUPS_USER_IDS: `${OTHER}, ${OWNER}` }), true);
assert.equal(projectBackupsEnabled(OWNER, { PROJECT_BACKUPS_ENABLED: "true", PROJECT_BACKUPS_USER_IDS: OTHER }), false);
assert.equal(projectBackupsEnabled(OWNER, { PROJECT_BACKUPS_ENABLED: "TRUE " }), false);

assert.equal(lastFinishedCommit([{ status: "failed", commit: SHA_NOW }, { status: "finished", commit: SHA_OLD }]), SHA_OLD);
assert.equal(lastFinishedCommit({ deployments: [{ status: "finished", commit: "HEAD" }] }), null);
assert.equal(lastFinishedCommit(null), null);

{ // Kapalı bayrak ve başkasının dağıtımı.
  const { api } = world();
  const disabled = makeProjectBackups({ enabled: () => false });
  await rejects(disabled.list(OWNER, DEP), "FEATURE_DISABLED");
  await rejects(api.list(OTHER, DEP), "DEPLOYMENT_NOT_FOUND");
  await rejects(api.list(OWNER, "../etc"), "DEPLOYMENT_NOT_FOUND");
}

{ // Motor satırı: değerler okunamaz, volume Coolify'ınki değil; boş yedek ya da yanlış yere geri yükleme olmaz.
  const { api, state, calls, deps } = world();
  state.envs = [{ uuid: "A", key: "A", value: null, value_hidden: true }];
  await rejects(api.createSnapshot(OWNER, DEP), "BACKUP_UNSUPPORTED");
  const engineApi = makeProjectBackups({ ...deps, findDeployment: async (...args) => ({ ...(await deps.findDeployment(...args)), runtime: "ENGINE" }) });
  await rejects(engineApi.requestVolumeRestore(OWNER, DEP, { volume: "abc123def456-dv-data", stamp: "20261215T020000Z", confirmation: "deneme-proje" }), "BACKUP_UNSUPPORTED");
  assert.deepEqual([state.snapshots.length, state.requests.length, calls.filter((c) => c[0] === "insert").length], [0, 0, 0]);
}

{ // Anlık görüntü şifreli saklanır; yanıt değer içermez.
  const { api, state, calls } = world();
  const snap = await api.createSnapshot(OWNER, DEP);
  assert.equal(snap.kind, "MANUAL");
  assert.equal(snap.envCount, 2);
  assert.equal(snap.commitSha, SHA_OLD);
  assert.ok(!JSON.stringify(snap).includes("s3cr3t"));
  assert.ok(!state.snapshots[0].payload_enc.includes("s3cr3t"));
  assert.ok(state.snapshots[0].payload_enc.startsWith(`enc:project-config:${DEP}:`));
  assert.deepEqual(calls.find((c) => c[0] === "prune"), ["prune", "MANUAL", SNAPSHOT_KEEP.MANUAL]);
  const listed = await api.list(OWNER, DEP);
  assert.equal(listed.config.length, 1);
  assert.deepEqual(listed.volumes, [{ stamp: "20261215T020000Z", volume: "abc123def456-dv-data", sizeBytes: 2048 }]);
  assert.ok(!JSON.stringify(listed).includes("s3cr3t"));
}

{ // Geri yükleme: onay ister; güvenlik görüntüsü → ayarlar → değişkenler → fazlayı sil → eski commit'i derle.
  const { api, state, calls } = world();
  const snap = await api.createSnapshot(OWNER, DEP);
  state.envs.push({ uuid: "e3", key: "ADDED_LATER", value: "x", is_buildtime: false });
  state.builds = [{ status: "finished", commit: SHA_NOW }];
  await rejects(api.restoreSnapshot(OWNER, DEP, snap.id, { confirmation: "yanlis" }), "RESTORE_CONFIRMATION_REQUIRED");
  await rejects(api.restoreSnapshot(OWNER, DEP, "66666666-6666-4666-8666-666666666666", { confirmation: "deneme-proje" }), "SNAPSHOT_NOT_FOUND");
  calls.length = 0;
  const result = await api.restoreSnapshot(OWNER, DEP, snap.id, { confirmation: "deneme-proje" });
  assert.deepEqual(calls.map((c) => c[0]), ["insert", "prune", "updateBuildSettings", "setEnvBulk", "removeEnvVar", "deployCommit"]);
  assert.equal(calls[0][1], "PRE_RESTORE");
  assert.equal(calls[2][1].nodeVersion, "keep");
  assert.deepEqual(calls[3][1], ["A", "SECRET"]);
  assert.equal(calls[4][1], "e3");
  assert.equal(calls[5][1], SHA_OLD);
  assert.equal(result.redeployedCommit, SHA_OLD);
  assert.equal(result.safetySnapshot.kind, "PRE_RESTORE");
}

{ // Aynı commit ya da commit desteklenmiyorsa yalnız ortam uygulanır; ayar okunamayan kaynakta ayar yazılmaz.
  const { api, calls } = world({ commitDeploy: false, buildSettingsThrows: true });
  const snap = await api.createSnapshot(OWNER, DEP);
  calls.length = 0;
  await api.restoreSnapshot(OWNER, DEP, snap.id, { confirmation: "deneme-proje" });
  assert.ok(!calls.some((c) => c[0] === "updateBuildSettings" || c[0] === "deployCommit"));
  assert.equal(calls.at(-1)[0], "applyRuntimeEnvironment");
}


{ // Güvenlik görüntüsünden sonra bir adım bozulursa müşteri geri dönüş noktasını (safetySnapshotId) alır.
  const { api, state } = world({ deployFails: true });
  const snap = await api.createSnapshot(OWNER, DEP);
  state.builds = [{ status: "finished", commit: SHA_NOW }];
  await assert.rejects(api.restoreSnapshot(OWNER, DEP, snap.id, { confirmation: "deneme-proje" }), (error) => {
    assert.equal(error.code, "RESTORE_INCOMPLETE");
    assert.equal(error.extra.cause, "BUILD_IN_PROGRESS");
    assert.equal(error.extra.safetySnapshotId, state.snapshots.find((s) => s.kind === "PRE_RESTORE").id);
    return true;
  });
}

{ // Çok fazla değişkenli yedek yazmaya başlamadan reddedilir.
  const { api, state, calls } = world();
  state.envs = Array.from({ length: 201 }, (_, i) => ({ uuid: `u${i}`, key: `K${i}`, value: "v", is_buildtime: false }));
  const snap = await api.createSnapshot(OWNER, DEP);
  calls.length = 0;
  await rejects(api.restoreSnapshot(OWNER, DEP, snap.id, { confirmation: "deneme-proje" }), "SNAPSHOT_UNREADABLE");
  assert.equal(calls.length, 0, "hiçbir şey yazılmadı, güvenlik görüntüsü bile alınmadı");
}

{ // Başka bir dağıtıma bağlı şifre bağlamı çözülemez.
  const { api, state } = world();
  const snap = await api.createSnapshot(OWNER, DEP);
  state.snapshots[0].payload_enc = state.snapshots[0].payload_enc.replace(DEP, "77777777-7777-4777-8777-777777777777");
  await rejects(api.restoreSnapshot(OWNER, DEP, snap.id, { confirmation: "deneme-proje" }), "SNAPSHOT_UNREADABLE");
}

{ // Güvenlik görüntüsü alınamazsa hiçbir şey değişmez.
  const { api, state, calls } = world();
  const snap = await api.createSnapshot(OWNER, DEP);
  state.envs = null; // listEnv patlar → güvenlik görüntüsü başarısız
  calls.length = 0;
  await rejects(api.restoreSnapshot(OWNER, DEP, snap.id, { confirmation: "deneme-proje" }), "SNAPSHOT_FAILED");
  assert.ok(!calls.some((c) => ["updateBuildSettings", "setEnvBulk", "removeEnvVar", "deployCommit", "applyRuntimeEnvironment"].includes(c[0])));
}

{ // Volume isteği yalnız bu dağıtımın kendi yedek listesinden; yol enjeksiyonu ve çift istek reddedilir.
  const { api } = world();
  const ok = { volume: "abc123def456-dv-data", stamp: "20261215T020000Z", confirmation: "deneme-proje" };
  await rejects(api.requestVolumeRestore(OWNER, DEP, { ...ok, confirmation: "" }), "RESTORE_CONFIRMATION_REQUIRED");
  await rejects(api.requestVolumeRestore(OWNER, DEP, { ...ok, volume: "../../etc" }), "VOLUME_BACKUP_NOT_FOUND");
  await rejects(api.requestVolumeRestore(OWNER, DEP, { ...ok, volume: "baskasinin-volume" }), "VOLUME_BACKUP_NOT_FOUND");
  await rejects(api.requestVolumeRestore(OWNER, DEP, { ...ok, stamp: "20261214T020000Z" }), "VOLUME_BACKUP_NOT_FOUND");
  const request = await api.requestVolumeRestore(OWNER, DEP, ok);
  assert.equal(request.status, "REQUESTED");
  await rejects(api.requestVolumeRestore(OWNER, DEP, ok), "RESTORE_IN_PROGRESS");
  await rejects(api.requestVolumeRestore(OTHER, DEP, ok), "DEPLOYMENT_NOT_FOUND");
}

{ // Zamanlanmış tur: bayrağı kapalı kullanıcıyı atlar, bir hatada durmaz.
  const { api } = world();
  const result = await api.runScheduled({
    targets: [{ id: DEP, user_id: OWNER }, { id: DEP, user_id: "99999999-9999-4999-8999-999999999999" }, { id: "88888888-8888-4888-8888-888888888888", user_id: OWNER }],
    logger: { warn() {} },
  });
  assert.deepEqual(result, { created: 1, failed: 0 });
}

console.log("✓ project-backups smoke");

{ // Rota kapsamı: geri yükleme yolları yeniden kimlik doğrulama ister; listeleme ve anlık görüntü istemez.
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const source = appSource;
  const pattern = runInNewContext(`${source.match(/const ACCOUNT_REAUTH_PATH = .*;/)[0]}\nACCOUNT_REAUTH_PATH`);
  assert.ok(pattern.test(`/deployments/${DEP}/backups/config/${OWNER}/restore`));
  assert.ok(pattern.test(`/deployments/${DEP}/backups/volumes/restore`));
  for (const bad of [`/deployments/${DEP}/backups`, `/deployments/${DEP}/backups/config/../restore`, `/deployments/${DEP}/backups/volumes/restore/x`]) {
    assert.ok(!pattern.test(bad), `not a reauth path: ${bad}`);
  }
  for (const route of ["/deployments/:id/backups/config/:snapshotId/restore", "/deployments/:id/backups/volumes/restore"]) {
    const line = source.match(new RegExp(`router\\.post\\("${route.replaceAll("/", "\\/")}"[^\\n]*`))[0];
    assert.match(line, /requireAccountReauth/);
    assert.match(line, /requireApproval/, "ajan jetonu kullanıcı onayı olmadan geri yükleyemez");
  }
  assert.match(source, /router\.get\("\/admin\/backups", admin\.requireAdminRead/);
}
const { approvalKindFor } = await import("./agent-approvals.js");
assert.equal(approvalKindFor({ method: "POST", pattern: "/deployments/:id/backups/config/:snapshotId/restore" }), "restore_config");
assert.equal(approvalKindFor({ method: "POST", pattern: "/deployments/:id/backups/volumes/restore" }), "restore_volume");
assert.equal(approvalKindFor({ method: "POST", pattern: "/deployments/:id/backups" }), null, "anlık görüntü almak yıkıcı değil");
console.log("✓ project-backups routes");
