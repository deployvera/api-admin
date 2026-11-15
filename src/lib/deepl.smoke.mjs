import assert from "node:assert/strict";
import { deeplEndpoint, translateCopy, TranslationError } from "./deepl.js";

assert.equal(deeplEndpoint("abc:fx"), "https://api-free.deepl.com/v2/translate");
assert.equal(deeplEndpoint("abc"), "https://api.deepl.com/v2/translate");

const calls = [];
const okFetch = async (url, init) => {
  const body = JSON.parse(init.body);
  calls.push({ url, init, body });
  return { ok: true, status: 200, json: async () => ({ translations: body.text.map((t) => ({ text: `[${body.target_lang}] ${t}` })) }) };
};

const result = await translateCopy({
  sourceLang: "tr", subject: "Merhaba", body: "Satır bir\n\nSatır iki\nSatır üç", apiKey: "key:fx", fetchImpl: okFetch,
});
assert.deepEqual(Object.keys(result).sort(), ["de", "en", "fr", "zh"], "source language is excluded");
assert.equal(calls.length, 4);
assert.equal(calls[0].url, "https://api-free.deepl.com/v2/translate");
assert.equal(calls[0].init.headers.Authorization, "DeepL-Auth-Key key:fx");
assert.ok(!("auth_key" in calls[0].body), "key only in header");
assert.equal(calls[0].body.source_lang, "TR");
const codes = Object.fromEntries(calls.map((c) => [c.body.target_lang, true]));
assert.deepEqual(Object.keys(codes).sort(), ["DE", "EN-US", "FR", "ZH-HANS"]);
assert.deepEqual(calls[0].body.text, ["Merhaba", "Satır bir", "Satır iki", "Satır üç"], "blank lines are not sent");
assert.equal(result.en.subject, "[EN-US] Merhaba");
assert.equal(result.en.body, "[EN-US] Satır bir\n\n[EN-US] Satır iki\n[EN-US] Satır üç", "line breaks preserved");

const targeted = await translateCopy({ sourceLang: "en", subject: "Hi", body: "Body", targets: ["en", "tr"], apiKey: "k", fetchImpl: okFetch });
assert.deepEqual(Object.keys(targeted), ["tr"]);
assert.equal(calls.at(-1).url, "https://api.deepl.com/v2/translate");
assert.equal(calls.at(-1).body.target_lang, "TR");

const statusFetch = (status) => async () => ({ ok: false, status, json: async () => ({}) });
const failure = async (opts) => translateCopy({ sourceLang: "tr", subject: "a", body: "b", apiKey: "k", ...opts }).catch((e) => e);
let err = await failure({ fetchImpl: statusFetch(456) });
assert.ok(err instanceof TranslationError); assert.equal(err.code, "TRANSLATION_QUOTA_EXCEEDED"); assert.equal(err.status, 429);
err = await failure({ fetchImpl: statusFetch(429) });
assert.equal(err.code, "TRANSLATION_BUSY");
err = await failure({ fetchImpl: statusFetch(403) });
assert.equal(err.code, "TRANSLATION_FAILED"); assert.ok(!String(err.message).includes("k:"), "no key in error");
err = await failure({ fetchImpl: async () => { throw new Error("network key=k"); } });
assert.equal(err.code, "TRANSLATION_FAILED"); assert.ok(!err.message.includes("network"));
err = await failure({ fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ translations: [] }) }) });
assert.equal(err.code, "TRANSLATION_FAILED", "malformed response");

const saved = process.env.DEEPL_API_KEY;
delete process.env.DEEPL_API_KEY;
err = await translateCopy({ sourceLang: "tr", subject: "a", body: "b", fetchImpl: okFetch }).catch((e) => e);
assert.equal(err.code, "TRANSLATION_NOT_CONFIGURED"); assert.equal(err.status, 503);
if (saved !== undefined) process.env.DEEPL_API_KEY = saved;
console.log("deepl smoke ok");
