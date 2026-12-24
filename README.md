# DeployVera API: admin overlay

Admin HTTP routes (`/api/admin/*`, `/api/mobile/admin/*`) for [deployvera/api](https://github.com/deployvera/api),
with their admin-only libraries and tests. It does not run on its own.

This is source-available software under [FSL-1.1-ALv2](LICENSE).

## Use

Copy it over a checkout of `api` taken from the same release:

```sh
rsync -a --exclude .git --exclude README.md ./api-admin/ ./api/
cd api && npm ci && npm test
```

The overlay adds `src/admin/routes.js`, which the API loads when present, and replaces `package.json` with one
whose test script includes the admin tests.

The admin screens are in [deployvera/web-admin](https://github.com/deployvera/web-admin); the customer panel is
[deployvera/web](https://github.com/deployvera/web) and the deployment engine is
[deployvera/engine](https://github.com/deployvera/engine).

Abuse-detection rules are not included in either repository; the stubs allow everything.

Keep admin routes on a private network.
