import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import { assertActorRepositoryAccess } from "./source-actor-access.js";

const seen = [];
const forbidden = new Set(["collab"]);
const mk = (name) => ({ assertRepositoryAccess: async (user, url) => { seen.push([name, user, url]); if (forbidden.has(user)) throw Object.assign(new Error("no access"), { code: `${name}_REPO_FORBIDDEN` }); return { id: 1 }; } });
const providers = { github: mk("GITHUB"), gitlab: mk("GITLAB"), gitea: mk("GITEA") };
const base = { ownerId: "owner", repoUrl: "https://example.test/o/private", providers };

// Collaborator (actor != owner): sahibin özel deposuna erişimi olmayan actor reddedilir.
for (const provider of ["GITHUB", "GITLAB", "GITEA"]) {
  await assert.rejects(assertActorRepositoryAccess({ ...base, provider, actorId: "collab" }), { code: `${provider}_REPO_FORBIDDEN` });
}
// Erişimi olan actor geçer ve actor kimliğiyle sorgulanır (sahip kimliğiyle DEĞİL).
seen.length = 0;
assert.equal(await assertActorRepositoryAccess({ ...base, provider: "GITHUB", actorId: "trusted" }), true);
assert.deepEqual(seen, [["GITHUB", "trusted", base.repoUrl]]);
// Sahibin kendi isteği ve herkese açık kaynak ek denetim yapmaz.
seen.length = 0;
assert.equal(await assertActorRepositoryAccess({ ...base, provider: "GITHUB", actorId: "owner" }), false);
assert.equal(await assertActorRepositoryAccess({ ...base, provider: "GITHUB", actorId: undefined }), false);
assert.equal(await assertActorRepositoryAccess({ ...base, provider: "PUBLIC", actorId: "collab" }), false);
assert.equal(seen.length, 0);

// Bağlantı denetimi (createDeployment/updateDeployment gerçekten çağırıyor, admin yolunda Gitea dönüşümü yok).
const src = fs.readFileSync(new URL("./deployments.js", import.meta.url), "utf8");
const create = src.slice(src.indexOf("export async function createDeployment"), src.indexOf("export async function createDeployment") + 9000);
for (const p of ["GITHUB", "GITLAB", "GITEA"]) assert.match(create, new RegExp(`assertActingUserRepositoryAccess\\("${p}", userId, repoUrl\\)`), `create ${p}`);
const update = src.slice(src.indexOf("const repoChanged = repoUrl !== deployment.repo_url"), src.indexOf("const repoChanged = repoUrl !== deployment.repo_url") + 5000);
for (const p of ["GITHUB", "GITLAB", "GITEA"]) assert.match(update, new RegExp(`assertActingUserRepositoryAccess\\("${p}", userId,`), `update ${p}`);
assert.doesNotMatch(update, /repoChanged \? \(authenticatedResourceActor\(\) \?\? userId\) : userId/, "yalnız actor denetimi kalmamalı");
assert.match(src, /if \(!publicOnly && source === "public" && internalGiteaCloneUrl\(repoUrl\)/, "yönetici public-only yolu Gitea'ya dönüşmez");
assert.match(appSource, /source: "public",\s*\}, \{ publicOnly: true \}\)/);
console.log("PASS: collaborator için actor + sahip depo erişimi (create/update); yönetici public-only müşteri Gitea jetonunu kullanmaz");
