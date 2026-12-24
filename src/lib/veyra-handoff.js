import crypto from "node:crypto";

/**
 * Yönetici "Veyra'yı aç" devri: host-api kısa ömürlü, tek kullanımlık, imzalı bir izin üretir;
 * Veyra (`GET /handoff?g=...`) imzayı aynı VEYRA_SERVICE_KEY ile doğrulayıp yönetici oturumunu açar.
 * Yeni bir sır yoktur: imza anahtarı, servis anahtarından alan ayrımlı HMAC ile türetilir
 * (ask çağrısında kullanılan Bearer değerinden farklı bir anahtardır).
 *
 * Biçim: `v1.<expEpochSec>.<nonce base64url 16 bayt>.<base64url HMAC-SHA256>`.
 * Tek kullanımlık olma Veyra tarafında (bellek içi nonce kümesi); süre en çok 60 sn.
 */
export const HANDOFF_VERSION = "v1";
export const HANDOFF_LABEL = "veyra-admin-handoff-v1";
export const HANDOFF_TTL_SECONDS = 60;
export const HANDOFF_PATH = "/handoff";

const hmac = (key, message) => crypto.createHmac("sha256", key).update(message, "utf8").digest();
const signature = (serviceKey, payload) => hmac(hmac(serviceKey, HANDOFF_LABEL), payload).toString("base64url");

export function issueHandoff(serviceKey, { now = Date.now(), ttlSeconds = HANDOFF_TTL_SECONDS } = {}) {
  const expiresAt = Math.floor(now / 1000) + ttlSeconds;
  const payload = `${HANDOFF_VERSION}.${expiresAt}.${crypto.randomBytes(16).toString("base64url")}`;
  return { grant: `${payload}.${signature(serviceKey, payload)}`, expiresAt: new Date(expiresAt * 1000).toISOString() };
}

/** Yalnız sınama için: Veyra'daki doğrulamanın birebir aynası. */
export function verifyHandoff(serviceKey, grant, now = Date.now()) {
  const parts = String(grant ?? "").split(".");
  if (parts.length !== 4 || parts[0] !== HANDOFF_VERSION || !/^\d{1,12}$/.test(parts[1])) return null;
  const expected = Buffer.from(signature(serviceKey, parts.slice(0, 3).join(".")), "base64url");
  const given = Buffer.from(parts[3], "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const expiresAt = Number(parts[1]);
  return expiresAt * 1000 > now && expiresAt * 1000 - now <= (HANDOFF_TTL_SECONDS + 5) * 1000 ? { nonce: parts[2], expiresAt } : null;
}

export function handoffUrl(config, grant) {
  return `${config.publicOrigin}${HANDOFF_PATH}?g=${encodeURIComponent(grant)}`;
}
