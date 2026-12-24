// Panel-API eşdeğerliği: panelin gizlediği/reddettiği işlemler doğrudan API çağrısında da reddedilir.
// Veritabanısız. Rapor: docs/PANEL_API_PARITY_2026-11-25.md
import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const {
  isInternalBlockedApiPath, creationPlanFeatures, isValidPort, autoDeployToggleBlock, legacyAutoDeployRestorable, paidFeaturesInUse,
  signupProfileProblem, profileRequiredFieldCleared, suspendedAppealProblem, ParityError,
} = await import("./panel-parity.js");
const { validateCreateInput, PAT_SCOPES, checkPatAccess } = await import("./personal-access-tokens.js");

const ok = (name) => console.log(`✓ ${name}`);
const src = (path) => readFile(new URL(path, import.meta.url), "utf8");

// 1) Internal: panelde kapalı fatura/plan alanları API'de de kapalı.
for (const path of ["/invoices", "/invoices/abc/pay", "/payments/paddle/checkout", "/admin/invoices",
  "/admin/invoices/x/mark-paid", "/admin/plans", "/admin/plans/starter", "/admin/revenue"]) {
  assert.equal(isInternalBlockedApiPath(path), true, path);
}
for (const path of ["/me", "/services/internal-project", "/admin/users", "/invoicesx", "/admin/planner", "/deployments/1"]) {
  assert.equal(isInternalBlockedApiPath(path), false, path);
}
const index = appSource;
assert.match(index, /router\.use\(\(req, res, next\) => \(internalMode\(\) && isInternalBlockedApiPath\(req\.path, req\.method\)/);
assert.ok(index.indexOf("isInternalBlockedApiPath(req.path)") < index.indexOf('router.get("/invoices"'),
  "Internal guard must be registered before invoice routes");
ok("internal: invoice/payment/plan/revenue API paths 404 like the hidden panel pages");

// 2) Ücretsiz paket: oluşturma ucu PATCH uçlarındaki Starter+ kurallarını atlayamaz.
assert.deepEqual(creationPlanFeatures({ planId: "container-free", giteaSource: false }), { autoDeploy: false });
assert.deepEqual(creationPlanFeatures({ planId: "container-free", giteaSource: true, requestedAutoDeploy: false }), { autoDeploy: false });
assert.throws(() => creationPlanFeatures({ planId: "container-free", giteaSource: true, requestedAutoDeploy: true }),
  (e) => e instanceof ParityError && e.code === "AUTO_DEPLOY_FREE_FORBIDDEN");
assert.throws(() => creationPlanFeatures({ planId: "container-free", previewAuthEnabled: true }),
  (e) => e.code === "PREVIEW_AUTH_FREE_FORBIDDEN");
assert.deepEqual(creationPlanFeatures({ planId: "starter", giteaSource: false }), { autoDeploy: true });
assert.deepEqual(creationPlanFeatures({ planId: "starter", giteaSource: true, requestedAutoDeploy: true }), { autoDeploy: true });
assert.deepEqual(creationPlanFeatures({ planId: "starter", previewAuthEnabled: true }), { autoDeploy: true });
// Açılış onarımı kullanıcının, karantinanın ya da ücretsiz paketin kapattığı otomatik dağıtımı açmaz.
const legacy = { plan_id: "container-basic", source_installation_id: null, quarantined_at: null };
assert.equal(legacyAutoDeployRestorable(legacy), true);
assert.equal(legacyAutoDeployRestorable({ ...legacy, plan_id: "container-free" }), false);
assert.equal(legacyAutoDeployRestorable({ ...legacy, source_installation_id: "42" }), false);
assert.equal(legacyAutoDeployRestorable({ ...legacy, quarantined_at: new Date() }), false);
assert.equal(legacyAutoDeployRestorable(undefined), false);
// Ücretsiz pakete taşımadan önce kapatılması gereken özellikler.
assert.deepEqual(paidFeaturesInUse({ deployment: { custom_domain: null, client_ip_mode: "TRANSPARENT" } }), []);
assert.equal(paidFeaturesInUse({ deployment: { custom_domain: "a.com" }, previewAuth: true, publicPort: true }).length, 3);
const deployments = await src("./deployments.js");
const moveFn = deployments.slice(deployments.indexOf("export async function moveDeployment("));
assert.ok(moveFn.indexOf("await assertNoPaidFeaturesForFreeMove") < moveFn.indexOf("await acquireServiceMutationLocks"), "taşıma kontrolü hiçbir değişiklikten önce çalışır");
assert.match(deployments, /NOW\(\), \$\{planFeatures\.autoDeploy\}\n\s*\)/, "INSERT must use the plan-checked auto_deploy");
assert.match(deployments, /if \(planFeatures\.autoDeploy\) \{\n\s*if \(!giteaOAuth\.autoDeployConfigured\(\)\)/,
  "Gitea push webhook is installed only when the plan allows auto-deploy");
assert.match(deployments, /auto_deploy = CASE WHEN \$\{targetService\.plan_id === "container-free"\} THEN FALSE ELSE auto_deploy END/,
  "Moving into a free service turns auto-deploy off");
ok("free plan: create cannot enable auto-deploy or preview password; move into free disables auto-deploy");

// 3) Port: panel yalnız rakam kabul eder.
for (const port of [1, 80, 3000, 65535]) assert.equal(isValidPort(port), true, String(port));
for (const port of [0, 65536, 8080.5, NaN, "3000", -1]) assert.equal(isValidPort(port), false, String(port));
assert.match(deployments, /if \(!isValidPort\(port\)\) throw new DeployError\("PORT_INVALID"/);
ok("create: non-integer port is rejected (PORT_INVALID)");

// 4) Herkese açık kaynakta otomatik dağıtım açılamaz (panel düğmesi kapalı).
assert.equal(autoDeployToggleBlock({ provider: "PUBLIC", enabled: true }), "AUTO_DEPLOY_UNAVAILABLE");
assert.equal(autoDeployToggleBlock({ provider: null, enabled: true }), "AUTO_DEPLOY_UNAVAILABLE");
assert.equal(autoDeployToggleBlock({ provider: "PUBLIC", enabled: false }), null, "turning off stays allowed");
assert.equal(autoDeployToggleBlock({ provider: "PUBLIC", enabled: true, managedLegacyGitea: true }), null);
assert.equal(autoDeployToggleBlock({ provider: "ZIP", enabled: true }), "AUTO_DEPLOY_UNAVAILABLE", "ZIP projesinde otomatik dağıtım yok");
assert.equal(autoDeployToggleBlock({ provider: "ZIP", enabled: false }), null);
assert.equal(autoDeployToggleBlock({ provider: "GITHUB", enabled: true }), null);
assert.equal(autoDeployToggleBlock({ provider: "GITHUB", enabled: true, resourceKind: "SERVICE" }), "AUTO_DEPLOY_UNAVAILABLE");
assert.match(deployments, /const toggleBlock = autoDeployToggleBlock\(/);
ok("auto-deploy toggle: PUBLIC source and SERVICE resources are refused server-side");

// 5) Kayıt: panelin ad/telefon kuralları ve panelin göndermediği alanlar.
assert.equal(signupProfileProblem({ name: "Ali", surname: "" }), null);
assert.equal(signupProfileProblem({ name: "Ayşe", surname: "Yılmaz", phone: "+90 532 123 45 67" }), null);
assert.equal(signupProfileProblem({ name: "A", surname: "" })?.code, "NAME_INVALID");
assert.equal(signupProfileProblem({})?.code, "NAME_INVALID");
assert.equal(signupProfileProblem({ name: "x".repeat(101), surname: "Y" })?.code, "NAME_INVALID");
assert.equal(signupProfileProblem({ name: "Ayşe", surname: "Y", phone: "1" })?.code, "PROFILE_PHONE_INVALID");
assert.equal(signupProfileProblem({ name: "Ayşe", surname: "Y", phone: "1".repeat(16) })?.code, "PROFILE_PHONE_INVALID");
assert.equal(signupProfileProblem({ name: "Ayşe", surname: "Y", birthdate: "2099-01-01" })?.code, "PROFILE_BIRTHDATE_INVALID");
assert.equal(signupProfileProblem({ name: "Ayşe", surname: "Y", gender: "robot" })?.code, "PROFILE_INVALID");
assert.equal(signupProfileProblem({ name: "Ayşe", surname: "Y", address: "a".repeat(501) })?.code, "PROFILE_INVALID");
assert.equal(signupProfileProblem({ name: "Ayşe", surname: "Y", zip: { $ne: 1 } })?.code, "PROFILE_INVALID");
assert.ok(index.indexOf("signupProfileProblem(req.body)") < index.indexOf("SELECT * FROM auth_register("),
  "Signup validation runs before the account is written");
ok("signup: name >= 3, phone 10-15 digits, unused profile fields bounded");

// 6) Profil: panelde zorunlu alanlar boşaltılamaz; gönderilmeyen alan serbest.
assert.equal(profileRequiredFieldCleared({ name: "" }), "name");
assert.equal(profileRequiredFieldCleared({ surname: "  " }), "surname");
assert.equal(profileRequiredFieldCleared({ country: null }), "country");
assert.equal(profileRequiredFieldCleared({ phone: "" }), null);
assert.equal(profileRequiredFieldCleared({ name: "Ayşe", country: "TR" }), null);
assert.match(await src("./profile.js"), /if \(profileRequiredFieldCleared\(input\)\) throw new ProfileError\("PROFILE_INVALID"\)/);
ok("profile: name/surname/country cannot be cleared by a direct PATCH /me");

// 7) Askıdaki hesap itirazı: panel mesaj >= 10 ister.
assert.equal(suspendedAppealProblem({ subject: "Hesap", message: "kısa" }), "TICKET_MESSAGE_INVALID");
assert.equal(suspendedAppealProblem({ subject: "ab", message: "yeterince uzun mesaj" }), "TICKET_SUBJECT_INVALID");
assert.equal(suspendedAppealProblem({ subject: "Hesap", message: "yeterince uzun mesaj" }), null);
assert.ok(index.indexOf("suspendedAppealProblem(req.body)") < index.indexOf("verifySuspendedSupportToken(req.body.supportToken)"));
ok("suspended appeal: subject >= 3, message >= 10 like the login form");

// 8) Ajan erişim anahtarı: panel yalnız read/deploy/env sunar; support yalnız OAuth (MCP) kapsamı.
assert.equal(validateCreateInput({ name: "ci", scopes: ["read", "support"], expiresInDays: 30 }).code, "INVALID_SCOPES");
assert.equal(validateCreateInput({ name: "ci", scopes: ["read", "deploy", "env"], expiresInDays: 30 }).ok, true);
assert.ok(PAT_SCOPES.includes("support"), "existing support-scoped credentials keep working on their routes");
assert.equal(checkPatAccess({ method: "POST", baseUrl: "/api", routePath: "/mcp-feedback", scopes: ["read", "support"] }).ok, true);
ok("PAT create: support scope is not mintable from the API (panel parity); OAuth keeps it");

// 9) Alan adı kaydı: uygun olmayan proje hedefi baştan reddedilir.
const domainRegistrations = await src("./domain-registrations.js");
assert.match(domainRegistrations, /const ineligible = customDomainIneligibility\(deployment\);/);
assert.ok(domainRegistrations.indexOf("customDomainIneligibility(deployment)") < domainRegistrations.indexOf("registrar.checkAvailability([parsed.domain])"),
  "eligibility is checked before availability, pricing and invoicing");
ok("domain registration: trial/free/private/inactive project targets are refused before an invoice");

// 10) Yönetim: destek yanıtı ve durumu yalnız açık yönetim kilidi ister (kurucu kararı: panel şifre sormuyor).
// requireAdminRead = requireAdminUnlocked: mobil cihazdan yazım yine cihaz imzalı işlem kanıtı ister.
for (const route of ['"/admin/tickets/:id/replies",\n  admin.requireAdminRead,', '"/admin/tickets/:id/status",\n  admin.requireAdminRead,']) {
  assert.ok(index.includes(route), route);
}
for (const route of [
  'router.delete("/mobile/admin/session", ...mobileAdmin, admin.requireAdminActionReauth,',
  'router.post("/mobile/admin/deployments/:id/repository-commits/:sha/deploy", ...mobileAdmin, admin.requireAdminActionReauth,',
  "router.post(`/mobile/admin/deployments/:id/${action}`, ...mobileAdmin, admin.requireAdminActionReauth,",
]) assert.ok(index.includes(route), route);
assert.match(index, /error\.message === "SERVICE_TERMINATED"/);
const migration = await src("../../db/202_admin_service_status_terminal.sql");
assert.match(migration, /current_status = 'TERMINATED' AND p_status <> 'TERMINATED'/);
assert.match(migration, /FOR UPDATE/);
ok("admin: ticket reply/status need the admin unlock only; mobile write routes need a device; TERMINATED is final");

// 11) Mobil cihaz jetonu kilit kapısını tek başına açmaz (web TOTP kilidinin karşılığı).
const adminSrc = await src("./admin.js");
assert.match(adminSrc, /if \(req\.method === "GET" \|\| req\.method === "HEAD"\) return mobileReadGate\(req, res, next\);\n\s*return actionProofGate\(req, res, next\);/);
assert.match(adminSrc, /export function requireAdminActionReauth\(req, res, next\) \{\n\s*requireAdminUnlockedBase\(req, res, \(\) => actionProofGate\(req, res, next\)\);/,
  "action reauth must not consume its one-time proof twice");
ok("mobile device token: unlock-level reads need a read window, writes need a signed action proof");

// 12) Veritabanı: hazırlanırken başlat/yeniden başlat yok.
assert.match(await src("./managed-databases.js"), /action !== "stop" && row\.status === "PROVISIONING"/);
ok("managed database: start/restart refused while PROVISIONING");
