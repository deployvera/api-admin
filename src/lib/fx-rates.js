/**
 * TCMB resmi günlük kur XML'ini (yedek olarak open.er-api.com) 15 dakikalık
 * bellek önbelleğiyle getirir ve yönetici toplam gelirini TRY/USD cinsinden birleştirir.
 */

const FX_CACHE_TTL_MS = 15 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;

let fxCache = { expiresAt: 0, value: null };

export function parseTcmbXml(xmlText) {
  const text = String(xmlText || "");
  const readRate = (code) => {
    const blockMatch = text.match(
      new RegExp(`<Currency[^>]*CurrencyCode="${code}"[^>]*>([\\s\\S]*?)<\\/Currency>`, "i"),
    );
    if (!blockMatch) return null;
    const sellMatch = blockMatch[1].match(/<ForexSelling>\s*([0-9]+(?:\.[0-9]+)?)\s*<\/ForexSelling>/i)
      || blockMatch[1].match(/<ForexBuying>\s*([0-9]+(?:\.[0-9]+)?)\s*<\/ForexBuying>/i);
    if (!sellMatch) return null;
    const val = Number(sellMatch[1]);
    return Number.isFinite(val) && val > 0 ? val : null;
  };
  const usdToTry = readRate("USD");
  const eurToTry = readRate("EUR");
  if (!usdToTry) return null;
  const eurToUsd = eurToTry ? eurToTry / usdToTry : null;
  return {
    usdToTry: Math.round(usdToTry * 10000) / 10000,
    eurToTry: eurToTry ? Math.round(eurToTry * 10000) / 10000 : null,
    eurToUsd: eurToUsd ? Math.round(eurToUsd * 10000) / 10000 : null,
    source: "tcmb",
  };
}

export async function getLiveFxRates({ fetchImpl = fetch, nowMs = Date.now() } = {}) {
  if (fetchImpl === fetch && fxCache.expiresAt > nowMs && fxCache.value) {
    return fxCache.value;
  }

  let parsed = null;
  try {
    const res = await fetchImpl("https://www.tcmb.gov.tr/kurlar/today.xml", {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.ok) {
      parsed = parseTcmbXml(await res.text());
    }
  } catch {
    // TCMB erişilemezse yedek kaynağa düş.
  }

  if (!parsed) {
    try {
      const res = await fetchImpl("https://open.er-api.com/v6/latest/USD", {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (res.ok) {
        const json = await res.json();
        const tryPerUsd = Number(json?.rates?.TRY);
        const eurPerUsd = Number(json?.rates?.EUR);
        if (Number.isFinite(tryPerUsd) && tryPerUsd > 0) {
          const eurToUsd = Number.isFinite(eurPerUsd) && eurPerUsd > 0 ? 1 / eurPerUsd : null;
          parsed = {
            usdToTry: Math.round(tryPerUsd * 10000) / 10000,
            eurToTry: eurToUsd ? Math.round(tryPerUsd * eurToUsd * 10000) / 10000 : null,
            eurToUsd: eurToUsd ? Math.round(eurToUsd * 10000) / 10000 : null,
            source: "open-er-api",
          };
        }
      }
    } catch {
      // Dış API yoksa son önbelleğe düş.
    }
  }

  if (parsed) {
    const value = { ...parsed, updatedAt: new Date(nowMs).toISOString() };
    if (fetchImpl === fetch) {
      fxCache = { expiresAt: nowMs + FX_CACHE_TTL_MS, value };
    }
    return value;
  }
  return fxCache.value;
}

const num = (v) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => Math.round(v * 100) / 100;

export function convertRevenueSummary(counts, fx) {
  if (!counts || !fx || !fx.usdToTry || fx.usdToTry <= 0) return null;
  const usdToTry = fx.usdToTry;
  const eurToTry = fx.eurToTry ?? (fx.eurToUsd ? fx.eurToUsd * usdToTry : usdToTry);
  const eurToUsd = fx.eurToUsd ?? (eurToTry / usdToTry);

  const monthTry = num(counts.revenue_month);
  const monthUsd = num(counts.revenue_month_usd);
  const monthEur = num(counts.revenue_month_eur);

  const allTry = num(counts.revenue_total);
  const allUsd = num(counts.revenue_total_usd);
  const allEur = num(counts.revenue_total_eur);

  return {
    usdToTry,
    eurToTry: round2(eurToTry * 100) / 100,
    eurToUsd: Math.round(eurToUsd * 10000) / 10000,
    source: fx.source,
    updatedAt: fx.updatedAt,
    monthTotalTry: round2(monthTry + monthUsd * usdToTry + monthEur * eurToTry),
    monthTotalUsd: round2(monthTry / usdToTry + monthUsd + monthEur * eurToUsd),
    allTimeTotalTry: round2(allTry + allUsd * usdToTry + allEur * eurToTry),
    allTimeTotalUsd: round2(allTry / usdToTry + allUsd + allEur * eurToUsd),
  };
}
