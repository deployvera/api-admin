/**
 * /admin/reauth yanıtını üretir.
 *
 * İşlem kapsamı istenmişse yalnız o yönteme ve yola bağlı, tek kullanımlık
 * işlem kanıtı verilir; genel 5 dakikalık onay işlemlerde yine kabul edilmez.
 * Ayrıca aynı şifre + TOTP ile 5 dakikalık görüntüleme onayı (`view`) da
 * döner. Yönetici az önce aynı güçte kimlik kanıtı verdi; işlemden sonra
 * sayfa yenilenirken şifrenin ikinci kez sorulmasının bir güvenlik getirisi
 * yok.
 *
 * mfaApi: { grantReauth(adminId), grantActionReauth(adminId, method, path, credential) }
 */
export async function grantAdminReauth(adminId, scope, credential, mfaApi) {
  if (!scope) return mfaApi.grantReauth(adminId);
  const action = await mfaApi.grantActionReauth(adminId, scope.method, scope.path, credential);
  const view = await mfaApi.grantReauth(adminId);
  return { ...action, view: { token: view.token, expiresInSeconds: view.expiresInSeconds } };
}
