# hi-shortener

Tiny URL shortener on Cloudflare Workers + D1 (SQLite). Serves `https://hi.kuyacarlo.dev/<slug>`.

## Endpoints

- `GET /<slug>` redirects (302) and increments `clicks`; unknown slug is 404.
- `POST /api/links` with `Authorization: Bearer <ADMIN_TOKEN>` and JSON `{ "url": "...", "slug": "optional" }` creates a link. Omit `slug` for a random 6-character one.
- `GET /api/links` lists links with click counts.
- `DELETE /api/links/<slug>` removes a link.

## Local

```sh
pnpm install
pnpm migrate:local
pnpm dev
```

Local admin token comes from `.dev.vars` (`ADMIN_TOKEN=...`).

## Deploy

Wrangler must target the magallanes account:

```sh
export CLOUDFLARE_ACCOUNT_ID=04a311dd63265e896ca15a8e8124f144
pnpm migrate:remote
pnpm deploy
```

Set the production bearer token with `wrangler secret put ADMIN_TOKEN` if it ever rotates.
