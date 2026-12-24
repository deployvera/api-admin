import { appSource } from "./app-source.test-helper.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseCityQuery, maskPersonEmail } from "./city-drilldown.js";

assert.deepEqual(parseCityQuery({ country: "tr", city: " Istanbul " }), { country: "TR", city: "Istanbul", days: 30 });
assert.deepEqual(parseCityQuery({ country: "DE", city: "Berlin", days: "9999" }), { country: "DE", city: "Berlin", days: 365 });
assert.equal(parseCityQuery({ country: "TUR", city: "x" }), null);
assert.equal(parseCityQuery({ country: "TR" }), null);
assert.equal(parseCityQuery({ country: "TR", city: "  " }), null);
assert.equal(maskPersonEmail("john@gmail.com"), "j***@gmail.com");
assert.equal(maskPersonEmail("nonsense"), "***");

// Rota: yalnız kilidi açık yönetici; çağrı denetlenir; denetim e-posta/şehir/IP içermez.
const index = appSource;
const block = index.match(/router\.get\("\/admin\/analytics\/audience\/city"[\s\S]*?\n\}\);/)?.[0] ?? "";
assert.match(block, /admin\.requireAdminRead/);
assert.match(block, /admin\.logAdmin\(req, "ANALYTICS_CITY_VIEW"[\s\S]*count: report\.people\.length/);
const audit = block.match(/logAdmin\([\s\S]*?\}\);/)[0];
assert.ok(!/email|city:|ip/i.test(audit.replace("targetType", "")), "denetim kaydı e-posta, şehir adı veya IP içermez");
const migration = await readFile(new URL("../../db/180_admin_city_drilldown.sql", import.meta.url), "utf8");
assert.match(migration, /LIMIT 20/);
assert.match(migration, /GRANT EXECUTE ON FUNCTION admin_city_drilldown\(uuid, text, text, integer\) TO hosting_app/);
assert.match(migration, /auth_user_role\(p_admin_id\)/);
console.log("✓ city-drilldown: query parsing, masking, audited + guarded route, 20-person cap, grants");
