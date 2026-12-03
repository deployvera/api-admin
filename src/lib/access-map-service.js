/**
 * Erişim haritası servisi: veritabanı fonksiyonları (db/214) + geo + ağ sınıflaması + proje eşlemesi. Bağımlılıklar enjekte edilir (testte sahte).
 * Hiçbir ağ çağrısı yapmaz. Yönetici kapısı çağıranda (index.js) bulunur.
 */
import { buildSummary, buildConnections, buildHostIndex, rangeWindow, topIpList, usersByIpMap, loadNetworks } from "./access-map.js";

export class AccessError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}

export function makeAccessMap({ run, geo, hostNames = () => new Map(), networks = () => loadNetworks(), now = Date.now }) {
  // run: { rollup(since, bucket, hosts|null), topPaths(since, hosts|null, limit), probableUsers(ips), deploymentHosts(), connectionRollup(since) }
  const loadIndex = async () => buildHostIndex(await run.deploymentHosts());

  async function usersFor(rows) {
    const ips = topIpList(rows, 25);
    return usersByIpMap(ips.length ? await run.probableUsers(ips) : []);
  }

  async function summary(rangeInput) {
    const { range, since, bucket } = rangeWindow(rangeInput, now());
    const [rows, index] = await Promise.all([run.rollup(since, bucket, null), loadIndex()]);
    const usersByIp = await usersFor(rows);
    return {
      range, since: since.toISOString(), bucket, generatedAt: new Date(now()).toISOString(), geoAvailable: geo.available(),
      ...buildSummary(rows, { index, networks: networks(), country: (ip) => geo.country(ip), usersByIp }),
    };
  }

  async function project(deploymentId, rangeInput) {
    const index = await loadIndex();
    const found = index.projects.get(String(deploymentId));
    if (!found) throw new AccessError("PROJECT_NOT_FOUND", 404);
    const { range, since, bucket } = rangeWindow(rangeInput, now());
    const [rows, topPaths] = await Promise.all([run.rollup(since, bucket, found.hosts), run.topPaths(since, found.hosts, 20)]);
    const usersByIp = await usersFor(rows);
    return {
      range, since: since.toISOString(), bucket, generatedAt: new Date(now()).toISOString(), geoAvailable: geo.available(),
      project: { id: found.id, name: found.name, kind: found.kind, status: found.status, hosts: found.hosts },
      ...buildSummary(rows, { index, networks: networks(), country: (ip) => geo.country(ip), usersByIp, restrictProject: found.id }),
      topPaths: topPaths.map((row) => ({ host: row.request_host, path: row.path, requests: Number(row.requests) })),
    };
  }

  async function connections(rangeInput) {
    const { range, since } = rangeWindow(rangeInput, now());
    const rows = await run.connectionRollup(since);
    const ips = [...new Set(rows.map((row) => row.remote_ip))].slice(0, 400);
    const usersByIp = usersByIpMap(ips.length ? await run.probableUsers(ips) : []);
    return {
      range, since: since.toISOString(), generatedAt: new Date(now()).toISOString(), geoAvailable: geo.available(),
      hosts: buildConnections(rows, { hostNames: hostNames(), networks: networks(), country: (ip) => geo.country(ip), usersByIp, now: now() }),
    };
  }

  return { summary, project, connections };
}

/** access_* SQL fonksiyonlarına (db/214) ince sarmalayıcı. */
export function sqlRunner(sql) {
  const hostsArg = (hosts) => (hosts ? sql.array(hosts) : null);
  return {
    rollup: (since, bucket, hosts) => sql`SELECT * FROM access_rollup(${since}, ${bucket}, ${hostsArg(hosts)}::text[])`,
    topPaths: (since, hosts, limit) => sql`SELECT * FROM access_top_paths(${since}, ${hostsArg(hosts)}::text[], ${limit})`,
    probableUsers: (ips) => sql`SELECT * FROM access_probable_users(${sql.array(ips)}::text[])`,
    deploymentHosts: () => sql`SELECT * FROM access_deployment_hosts()`,
    connectionRollup: (since) => sql`SELECT * FROM access_connection_rollup(${since})`,
  };
}
