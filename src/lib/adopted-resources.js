/**
 * Örnek Workspace: çalışan bir Coolify kaynağını (n8n, GlitchTip, Uptime Kuma ...) bir panel kullanıcısına bağlar.
 * Bağlanan kaynak kullanıcının panelinde kendi uygulaması gibi görünür; kaynağın sahibi platformdur.
 * Bu modül Coolify'a YALNIZ okuma yapar (liste/getResource). Bağlantıyı kaldırmak yalnız panel satırını siler.
 */
import { applicationMetadata } from "./coolify.js";

export class AdoptError extends Error {
  constructor(code, status = 400, message = code) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const ADOPTABLE_KINDS = Object.freeze(["APPLICATION", "SERVICE"]);

export const normalizeAdoptKind = (value) => {
  const kind = String(value ?? "").trim().toUpperCase();
  if (!ADOPTABLE_KINDS.includes(kind)) throw new AdoptError("INVALID_KIND", 400, "kind must be APPLICATION or SERVICE");
  return kind;
};

const UUID = /^[a-z0-9]{8,64}$/i;
export const normalizeCoolifyUuid = (value) => {
  const uuid = String(value ?? "").trim();
  if (!UUID.test(uuid)) throw new AdoptError("INVALID_UUID", 400, "coolify_uuid is invalid");
  return uuid;
};

export const normalizeAdoptName = (value, fallback) => {
  const name = String(value ?? "").trim() || String(fallback ?? "").trim();
  if (name.length < 1 || name.length > 120) throw new AdoptError("INVALID_NAME", 400, "name must be 1-120 characters");
  return name;
};

/** Coolify ham durumu ("running:healthy", "exited:unhealthy") → panel durumu. */
export function adoptedStatusFromCoolify(raw) {
  const [runtime, health] = String(raw ?? "").trim().toLowerCase().split(":");
  if (runtime === "running") return health === "unhealthy" ? "FAILED" : "LIVE";
  if (runtime === "starting" || runtime === "restarting") return "STARTING";
  if (runtime === "exited" || runtime === "stopped" || runtime === "degraded") return runtime === "degraded" ? "FAILED" : "STOPPED";
  return "STOPPED";
}

/** İlk geçerli http(s) adres (paneldeki domain sütunu şemayla saklanır). */
export function firstFqdn(resource) {
  const nested = Array.isArray(resource?.applications) ? resource.applications.map((a) => a?.fqdn).filter(Boolean) : [];
  const joined = [resource?.fqdn, ...nested].filter(Boolean).join(",");
  return applicationMetadata({ fqdn: joined }).domain ?? null;
}

const nameOf = (value) => (value && typeof value === "object" ? value.name ?? null : null);

/** Coolify nesnesini yönetici listesi satırına çevirir. */
export function describeResource(resource, kind) {
  const environment = resource?.environment ?? null;
  return {
    uuid: String(resource?.uuid ?? ""),
    name: String(resource?.name ?? ""),
    kind,
    type: kind === "SERVICE" ? (resource?.service_type ?? null) : (resource?.build_pack ?? null),
    status: String(resource?.status ?? resource?.application_status ?? ""),
    server: nameOf(resource?.server) ?? nameOf(resource?.destination?.server) ?? null,
    fqdn: firstFqdn(resource),
    project: nameOf(environment?.project) ?? nameOf(resource?.project) ?? null,
    environment: nameOf(environment),
  };
}

/** Henüz bağlı olmayanlar. Boş uuid'ler atılır. */
export function filterAdoptable(resources, linkedUuids) {
  const linked = new Set([...linkedUuids].map(String));
  return resources.filter((item) => item.uuid && !linked.has(item.uuid));
}

export function makeAdoptedResources({ sql, withUser, coolify, ensureTargetService }) {
  return {
    async listAdoptable() {
      const [applications, services, linkedRows] = await Promise.all([
        coolify.listApplications(),
        coolify.listServices(),
        sql`SELECT * FROM admin_adopted_linked_uuids()`,
      ]);
      const linked = linkedRows.map((row) => row.coolify_app_uuid);
      const all = [
        ...services.map((item) => describeResource(item, "SERVICE")),
        ...applications.map((item) => describeResource(item, "APPLICATION")),
      ];
      return filterAdoptable(all, linked).sort((a, b) => a.name.localeCompare(b.name));
    },

    async listAdopted() {
      const rows = await sql`SELECT * FROM admin_list_adopted()`;
      return rows.map((row) => ({
        id: row.id,
        userId: row.user_id,
        userEmail: row.user_email,
        userName: row.user_name ?? null,
        name: row.name,
        status: row.status,
        domain: row.domain ?? null,
        kind: row.coolify_resource_kind ?? "APPLICATION",
        coolifyUuid: row.coolify_app_uuid,
        createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
      }));
    },

    async adopt({ coolifyUuid, kind, userId, name }) {
      const resourceKind = normalizeAdoptKind(kind);
      const uuid = normalizeCoolifyUuid(coolifyUuid);
      if (!/^[0-9a-f-]{36}$/i.test(String(userId ?? ""))) throw new AdoptError("USER_NOT_FOUND", 404);
      const [owner] = await sql`SELECT auth_user_role(${userId}::uuid) AS role`;
      if (!owner?.role) throw new AdoptError("USER_NOT_FOUND", 404);

      const linked = await sql`SELECT * FROM admin_adopted_linked_uuids()`;
      if (linked.some((row) => row.coolify_app_uuid === uuid)) throw new AdoptError("ALREADY_ADOPTED", 409);

      let resource;
      try {
        resource = await coolify.getResource(resourceKind, uuid);
      } catch (error) {
        if (error?.status === 404) throw new AdoptError("RESOURCE_NOT_FOUND", 404);
        throw error;
      }
      if (!resource?.uuid) throw new AdoptError("RESOURCE_NOT_FOUND", 404);

      const serviceId = await ensureTargetService(userId);
      const displayName = normalizeAdoptName(name, resource.name);
      const status = adoptedStatusFromCoolify(resource.status ?? resource.application_status);
      const domain = firstFqdn(resource);
      try {
        const [row] = await withUser(userId, (tx) => tx`
          INSERT INTO deployments (
            service_id, user_id, name, repo_url, status, domain,
            coolify_app_uuid, coolify_resource_kind, adopted, auto_deploy
          ) VALUES (
            ${serviceId}, ${userId}, ${displayName}, NULL, ${status}, ${domain},
            ${uuid}, ${resourceKind}, true, false
          ) RETURNING id, name, status, domain, service_id
        `);
        return { id: row.id, userId, serviceId: row.service_id, name: row.name, status: row.status, domain: row.domain, kind: resourceKind, coolifyUuid: uuid };
      } catch (error) {
        if (error?.code === "23505") {
          if (String(error.constraint_name || error.constraint || "").includes("domain")) {
            throw new AdoptError("DOMAIN_IN_USE", 409, "Bu kaynağın adresi başka bir kayıtta kullanılıyor");
          }
          throw new AdoptError("ALREADY_ADOPTED", 409);
        }
        throw error;
      }
    },

    /** Yalnız panel satırı silinir; Coolify çağrısı YOKTUR. */
    async detach(deploymentId) {
      if (!/^[0-9a-f-]{36}$/i.test(String(deploymentId ?? ""))) throw new AdoptError("ADOPTED_NOT_FOUND", 404);
      const [row] = await sql`SELECT * FROM admin_detach_adopted(${deploymentId}::uuid)`;
      if (!row) throw new AdoptError("ADOPTED_NOT_FOUND", 404);
      return { id: row.id, userId: row.user_id, name: row.name, coolifyUuid: row.coolify_app_uuid };
    },
  };
}

export const ADOPT_SERVICE_LABEL = "Altyapı";

/**
 * Bağlanan kaynağın yaşayacağı hizmet satırı: kullanıcının mevcut etkin Internal projesi; yoksa
 * createInternalProject yoluyla "Altyapı" adlı bir proje. Bağlı satırlar kota tüketmediği için boyut önemsizdir.
 */
export function makeEnsureTargetService({ sql, withUser, createProject, env = process.env }) {
  return async function ensureTargetService(userId) {
    const [existing] = await withUser(userId, (tx) => tx`
      SELECT id FROM services
      WHERE user_id = ${userId} AND status = 'ACTIVE'
      ORDER BY created_at ASC LIMIT 1
    `);
    if (existing) return existing.id;
    let planId = String(env.INTERNAL_ADOPT_PLAN_ID || "").trim();
    if (!planId) {
      const [plan] = await sql`
        SELECT id FROM plans WHERE active = true AND kind = 'CONTAINER' AND id <> 'container-free' ORDER BY sort_order ASC, id ASC LIMIT 1
      `;
      planId = plan?.id;
    }
    if (!planId) throw new AdoptError("NO_PLAN_AVAILABLE", 409, "Kaynak profili bulunamadı");
    const project = await createProject(userId, { planId, label: ADOPT_SERVICE_LABEL });
    return project.id;
  };
}
