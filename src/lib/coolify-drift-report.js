/**
 * Yönetici Coolify kayma raporu (salt okunur). DB satırlarını (admin_coolify_drift_rows) ve Coolify'ın
 * uygulama/veritabanı/servis listelerini karşılaştırır. Yalnız uuid, ad, durum ve sınıf döner; sır yok, yazma yok.
 */
export const PLATFORM_PROJECT_NAME = "DeployVera";

const runningStatus = (status) => /^(running|healthy|live)/i.test(String(status || ""));
const stoppedStatus = (status) => /^(exited|stopped)/i.test(String(status || ""));
const TRANSITIONAL = new Set(["QUEUED", "BUILDING", "STARTING"]);

function apiOnlyReason(row) {
  if (row.service_status === "SUSPENDED") return "suspended";
  if (row.service_status === "TERMINATED") return "terminated";
  return "other";
}

/** Saf: bizim satırlar + Coolify listeleri -> kategorili rapor. */
export function buildDriftReport({
  rows = [], applications = [], databases = [], services = [],
  projectNameByEnvId = new Map(), platformProject = PLATFORM_PROJECT_NAME,
} = {}) {
  const coolify = new Map();
  const add = (kind, list) => { for (const item of list) if (item?.uuid) coolify.set(item.uuid, { kind, item }); };
  add("APPLICATION", applications); add("DATABASE", databases); add("SERVICE", services);
  const known = new Set(rows.map((row) => row.coolify_uuid).filter(Boolean));

  const statusMismatch = [];
  const apiOnly = { suspended: [], terminated: [], other: [] };
  for (const row of rows) {
    const live = coolify.get(row.coolify_uuid);
    if (!live) {
      apiOnly[apiOnlyReason(row)].push({ kind: row.kind, id: row.id, name: row.name, coolify_uuid: row.coolify_uuid });
      continue;
    }
    if (row.kind !== "DEPLOYMENT" || live.kind !== "APPLICATION" || TRANSITIONAL.has(row.status)) continue;
    const coolifyStatus = String(live.item.status ?? "");
    const wrongStopped = (row.status === "STOPPED" || row.status === "FAILED") && runningStatus(coolifyStatus);
    const wrongLive = row.status === "LIVE" && stoppedStatus(coolifyStatus);
    if (!wrongStopped && !wrongLive) continue;
    const suspended = row.service_status === "SUSPENDED";
    statusMismatch.push({
      id: row.id, name: row.name, coolify_uuid: row.coolify_uuid, ours: row.status, coolify: coolifyStatus,
      stopped_by_user: Boolean(row.stopped_by_user_at), suspended, quarantined: Boolean(row.quarantined_at), adopted: Boolean(row.adopted),
      // Periyodik onarımın düzelteceği satır (migration 261 ile aynı koşul; son 10 dk yaşı hariç).
      heal_eligible: wrongStopped && row.status === "STOPPED" && !row.stopped_by_user_at && !row.adopted && !row.quarantined_at && !suspended,
    });
  }

  const coolifyOnly = { customer: [], platform: [], unknown_project: [] };
  for (const [uuid, { kind, item }] of coolify) {
    if (known.has(uuid)) continue;
    const project = projectNameByEnvId.get(String(item.environment_id)) ?? null;
    const scope = project === null ? "unknown_project" : project === platformProject ? "platform" : "customer";
    coolifyOnly[scope].push({ kind, uuid, name: item.name ?? null, status: item.status ?? null, project });
  }

  const count = (list) => list.length;
  return {
    summary: {
      status_mismatch: count(statusMismatch),
      api_only: Object.fromEntries(Object.entries(apiOnly).map(([k, v]) => [k, count(v)])),
      coolify_only: Object.fromEntries(Object.entries(coolifyOnly).map(([k, v]) => [k, count(v)])),
    },
    status_mismatch: statusMismatch,
    api_only: apiOnly,
    coolify_only: coolifyOnly,
  };
}

/** Coolify okuması: ortam id -> proje adı (proje başına tek istek, sınırlı eşzamanlılık). */
export async function readCoolifySnapshot(client, { concurrency = 4 } = {}) {
  const [applications, databases, services, projects] = await Promise.all([
    client.listApplications(), client.listDatabases(), client.listServices(), client.listProjects(),
  ]);
  const projectNameByEnvId = new Map();
  for (let i = 0; i < projects.length; i += concurrency) {
    await Promise.all(projects.slice(i, i + concurrency).map(async (project) => {
      const detail = await client.getProject(project.uuid).catch(() => null);
      for (const env of detail?.environments ?? []) projectNameByEnvId.set(String(env.id), project.name);
    }));
  }
  return { applications, databases, services, projectNameByEnvId };
}
