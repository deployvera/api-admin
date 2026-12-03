/**
 * Erişim haritası: dış IP'nin ülkesi, YALNIZ çevrimdışı mmdb dosyasından (ACCESS_GEOIP_DB). Dosya yoksa/bozuksa ülke yok ("İnternet").
 * Hiçbir ağ çağrısı yapılmaz, hiçbir şey indirilmez. Dosya 10 dakikada bir değişiklik için denetlenir (sunucuyu yeniden başlatmak gerekmez).
 */
import fs from "node:fs";
import { openMmdb } from "./mmdb.js";

const RECHECK_MS = 10 * 60_000;

export function countryFromRecord(record) {
  const code = record?.country?.iso_code ?? record?.registered_country?.iso_code ?? record?.country_code ?? null;
  return typeof code === "string" && /^[A-Za-z]{2}$/.test(code) ? code.toUpperCase() : null;
}

/** env.ACCESS_GEOIP_DB yoksa her zaman null döndüren güvenli arayıcı. */
export function makeGeoLookup({ env = process.env, fsImpl = fs, now = Date.now, log = console } = {}) {
  const file = String(env.ACCESS_GEOIP_DB || "").trim();
  let reader = null;
  let mtime = 0;
  let checkedAt = 0;
  let warned = false;

  function refresh() {
    if (!file) return;
    const at = now();
    if (at - checkedAt < RECHECK_MS && (reader || warned)) return;
    checkedAt = at;
    try {
      const stat = fsImpl.statSync(file);
      if (reader && stat.mtimeMs === mtime) return;
      reader = openMmdb(fsImpl.readFileSync(file));
      mtime = stat.mtimeMs;
      warned = false;
    } catch (error) {
      reader = null;
      if (!warned) log.warn?.(`[access] GeoIP veritabanı okunamadı (${error.code || error.message}); ülke gösterilmeyecek`);
      warned = true;
    }
  }

  return {
    enabled: () => Boolean(file),
    available: () => { refresh(); return Boolean(reader); },
    country(ip) {
      refresh();
      if (!reader) return null;
      try { return countryFromRecord(reader.lookup(ip)); } catch { return null; }
    },
  };
}
