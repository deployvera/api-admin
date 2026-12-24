const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

/** Yönetim listelerinde istemciden gelen `limit` değerini 1..200 aralığına sıkıştırır. */
export function clampListLimit(value, { fallback = DEFAULT_LIMIT, max = MAX_LIMIT } = {}) {
  const parsed = Math.trunc(Number(value));
  if (!Number.isFinite(parsed) || parsed === 0) return fallback;
  return Math.min(Math.max(parsed, 1), max);
}
