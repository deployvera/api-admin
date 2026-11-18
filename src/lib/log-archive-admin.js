import {
  ARCHIVE_KINDS, buildExportManifest, chainKeyFor, entryMetadata, listArchive, verifyChain,
} from "./log-archive.js";
import sql from "../config/db.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EXPORT_ENTRIES = 2000;
const MAX_EXPORT_CHAINS = 25;
const DISCOVERY_PAGE = 500; // admin_log_archive_list üst sınırı
const MAX_DISCOVERY_PAGES = 200;

export class LogArchiveRequestError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const uuidOrNull = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (!UUID.test(String(value))) throw new LogArchiveRequestError("LOG_ARCHIVE_FILTER_INVALID");
  return String(value);
};
const dateOrNull = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const parsed = new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) throw new LogArchiveRequestError("LOG_ARCHIVE_FILTER_INVALID");
  return parsed;
};

/** Sorgu/gövde -> doğrulanmış süzgeç. Hiçbir değer SQL'e metin olarak gitmez (parametre). */
export function parseArchiveFilters(input = {}) {
  const kind = input.kind ? String(input.kind).toUpperCase() : null;
  if (kind && !ARCHIVE_KINDS.includes(kind)) throw new LogArchiveRequestError("LOG_ARCHIVE_FILTER_INVALID");
  const from = dateOrNull(input.from);
  const to = dateOrNull(input.to);
  if (from && to && from >= to) throw new LogArchiveRequestError("LOG_ARCHIVE_FILTER_INVALID");
  return {
    deploymentId: uuidOrNull(input.deploymentId),
    userId: uuidOrNull(input.userId),
    kind,
    from,
    to,
  };
}

/** Denetim kaydına yalnız kimlik/aralık yazılır, içerik asla. */
export const auditableFilters = (filters) => ({
  deploymentId: filters.deploymentId, userId: filters.userId, kind: filters.kind,
  from: filters.from?.toISOString() ?? null, to: filters.to?.toISOString() ?? null,
});

export async function listForAdmin(filters, { limit = 100, offset = 0 } = {}, { db = sql } = {}) {
  const take = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 100)));
  const entries = await listArchive(
    { ...filters, limit: take + 1, offset: Math.max(0, Math.trunc(Number(offset) || 0)) },
    { db },
  );
  return { entries: entries.slice(0, take), hasMore: entries.length > take };
}

/**
 * Hukuki talep paketi: manifest (hash'ler) + zincir doğrulama sonucu. Doğrulama
 * zincirin TAMAMI üzerindendir; süzgeçler yalnız manifestteki satırları daraltır.
 */
export async function exportBundle(filters, { requestedBy, legalReference, includeContent = false }, { db = sql, now = new Date() } = {}) {
  if (!filters.deploymentId && !filters.userId) throw new LogArchiveRequestError("LOG_ARCHIVE_SCOPE_REQUIRED");
  const inRange = (row) => (!filters.kind || row.kind === filters.kind)
    && (!filters.from || new Date(row.occurred_at) >= filters.from)
    && (!filters.to || new Date(row.occurred_at) < filters.to);

  let chainKeys;
  if (filters.deploymentId) {
    chainKeys = [chainKeyFor({ deploymentId: filters.deploymentId })];
  } else {
    // Hesap kapsamı: o hesabın satırlarının geçtiği TÜM zincirler. Yalnız en yeni 500 satıra bakmak ve
    // 25 zincire dilimlemek eski zincirleri sessizce atlıyordu; tüm sayfalar taranır, sınır aşılırsa hata verilir.
    // Denetim: log-archive/user-scope-export-chain-discovery-truncation.
    const found = new Set();
    for (let page = 0; ; page += 1) {
      if (page >= MAX_DISCOVERY_PAGES) throw new LogArchiveRequestError("LOG_ARCHIVE_EXPORT_TOO_LARGE", 413);
      const rows = await listArchive({ userId: filters.userId, limit: DISCOVERY_PAGE, offset: page * DISCOVERY_PAGE }, { db });
      for (const row of rows) found.add(row.chainKey);
      if (found.size > MAX_EXPORT_CHAINS) throw new LogArchiveRequestError("LOG_ARCHIVE_EXPORT_TOO_LARGE", 413);
      if (rows.length < DISCOVERY_PAGE) break;
    }
    chainKeys = [...found];
  }

  const collected = [];
  const verifications = [];
  for (const chainKey of chainKeys) {
    verifications.push(await verifyChain({ chainKey }, {
      db,
      onRows: (page) => {
        for (const row of page) {
          if (!inRange(row)) continue;
          if (filters.userId && !filters.deploymentId && row.user_id !== filters.userId) continue;
          if (collected.length >= MAX_EXPORT_ENTRIES) throw new LogArchiveRequestError("LOG_ARCHIVE_EXPORT_TOO_LARGE", 413);
          collected.push(includeContent ? row : { ...row, content_gzip: undefined, content: undefined });
        }
      },
    }));
  }

  const verification = {
    ok: verifications.every((item) => item.ok),
    chains: verifications,
    note: "Dogrulama zincirin tamamini kapsar; en eski kaydin onceki hash'i capa kabul edilir. "
      + "Kuyruk kesilmesi icin headChainSha256 degerini bagimsiz bir yerde sakla.",
  };
  const entries = collected.map((row) => ({ ...row, seq: Number(row.seq) }));
  return buildExportManifest({
    entries, verification, filters: auditableFilters(filters), requestedBy, legalReference,
    generatedAt: now, includeContent,
  });
}

export { entryMetadata };
