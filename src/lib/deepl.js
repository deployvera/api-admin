import { NEWSLETTER_LANGUAGES } from "./newsletter-content.js";

const FREE_URL = "https://api-free.deepl.com/v2/translate";
const PRO_URL = "https://api.deepl.com/v2/translate";
const TIMEOUT_MS = 15_000;

const TARGET_CODES = { tr: "TR", en: "EN-US", de: "DE", fr: "FR", zh: "ZH-HANS" };
const SOURCE_CODES = { tr: "TR", en: "EN", de: "DE", fr: "FR", zh: "ZH" };

export class TranslationError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

/** DeepL API Free keys end in ":fx" and use a different host. */
export const deeplEndpoint = (apiKey) => (apiKey.endsWith(":fx") ? FREE_URL : PRO_URL);

const failureFor = (status) => {
  if (status === 456) return new TranslationError("TRANSLATION_QUOTA_EXCEEDED", 429);
  if (status === 429 || status === 529) return new TranslationError("TRANSLATION_BUSY", 429);
  return new TranslationError("TRANSLATION_FAILED", 502);
};

async function callDeepl({ apiKey, fetchImpl, text, sourceLang, targetLang }) {
  let response;
  try {
    response = await fetchImpl(deeplEndpoint(apiKey), {
      method: "POST",
      headers: { Authorization: `DeepL-Auth-Key ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        source_lang: SOURCE_CODES[sourceLang],
        target_lang: TARGET_CODES[targetLang],
        preserve_formatting: true,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new TranslationError("TRANSLATION_FAILED", 502);
  }
  if (!response.ok) throw failureFor(response.status);
  let json;
  try { json = await response.json(); } catch { throw new TranslationError("TRANSLATION_FAILED", 502); }
  const out = json?.translations;
  if (!Array.isArray(out) || out.length !== text.length || out.some((item) => typeof item?.text !== "string")) {
    throw new TranslationError("TRANSLATION_FAILED", 502);
  }
  return out.map((item) => item.text);
}

/**
 * Translates one subject + body into every requested language.
 * The body is sent line by line (blank lines are re-inserted locally) so the
 * paragraph structure of the plain text survives exactly.
 */
export async function translateCopy({ sourceLang, subject, body, targets, apiKey = process.env.DEEPL_API_KEY, fetchImpl = fetch }) {
  const key = String(apiKey ?? "").trim();
  if (!key) throw new TranslationError("TRANSLATION_NOT_CONFIGURED", 503);
  const wanted = (targets?.length ? targets : NEWSLETTER_LANGUAGES).filter((lang) => lang !== sourceLang && TARGET_CODES[lang]);
  const lines = String(body).split(/\r?\n/);
  const filled = lines.map((line, index) => ({ line, index })).filter((entry) => entry.line.trim());
  const text = [subject, ...filled.map((entry) => entry.line)];

  const results = await Promise.all(wanted.map(async (lang) => {
    const translated = await callDeepl({ apiKey: key, fetchImpl, text, sourceLang, targetLang: lang });
    const outLines = [...lines];
    filled.forEach((entry, i) => { outLines[entry.index] = translated[i + 1]; });
    return [lang, { subject: translated[0].replace(/[\r\n]+/g, " ").trim(), body: outLines.join("\n") }];
  }));
  return Object.fromEntries(results);
}

export const isTranslationSource = (lang) => Boolean(SOURCE_CODES[lang]);
