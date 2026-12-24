# HANDOFF: hi-shortener UI + access-key gate

Date: 2026-12-22
Project: `~/projects/hi-shortener`
Live host: `https://hi.kuyacarlo.dev`

## Goal

Tiny URL shortener on Cloudflare Workers + D1 (SQLite), plus a Typeform-style
one-question-at-a-time UI for shortening URLs.

Access tiers the user described:
- `p1 = p2 = us` (owners). Can shorten a URL without a guest key.
- `p3 = everyone else`. Must enter a valid access key first when the gate is on.
- The key gate is configurable so it can be opened or locked as needed.

No frameworks, no extra services. Plain TypeScript Worker, one D1 database,
static HTML/CSS/JS UI. Must stay fast on Cloudflare Workers.

## Current state (already built, deployed earlier without approval)

The user was annoyed that the initial build + deploy happened before an
explicit go-ahead. **Do not deploy or change remote Cloudflare resources
without an explicit instruction from the user.**

What exists now:
- Worker `hi-shortener` deployed to custom domain `hi.kuyacarlo.dev`.
- D1 database `hi-shortener-db`, id `7e8083d5-58f9-46af-94a6-5982e1ffadfe`,
  binding `DB`.
- Migration `migrations/0001_init.sql` applied to local and remote.
- `ADMIN_TOKEN` set as a Worker secret in production, and stored locally in
  `.dev.vars` (gitignored).
- Local worker code in `src/index.ts`: raw `fetch` handler, no frameworks.
- Existing endpoints:
  - `GET /<slug>` -> 302 redirect, increments `clicks`; unknown slug 404.
  - `POST /api/links` (Bearer `ADMIN_TOKEN`) `{url, slug?}` -> create. Random
    6-char slug when omitted. Duplicate explicit slug 409.
  - `GET /api/links` (Bearer `ADMIN_TOKEN`) -> list with click counts.
  - `DELETE /api/links/<slug>` (Bearer `ADMIN_TOKEN`) -> delete.
  - `GET /` -> plain text `hi.kuyacarlo.dev`.
- Local behavior verified via `wrangler dev` + curl: auth 401, invalid URL 400,
  create, duplicate 409, redirect 302, click increment, list, delete, 404 after
  delete.
- Remote smoke test was interrupted after root 200 and no-auth 401. The remote
  create/redirect checks did not run, so prod DB is likely empty. Verify before
  assuming.
- Not a git repo yet (no `.git`, no initial commit).

## Open decisions (ask user before implementing)

1. Owner sign-in in the UI:
   - Recommended: owner enters the admin token once in the UI, saved in
     `localStorage`, sent as `Authorization: Bearer ...`. Zero extra setup.
   - Alternative: Cloudflare Access login on the UI.
2. Guest keys:
   - Recommended: per-person keys in D1 with label, optional max uses, optional
     expiry, revoke flag.
   - Alternative: one shared guest key from env/secret.
3. Gate toggle:
   - Recommended: stored in D1, live toggle via admin API/UI.
   - Alternative: `REQUIRE_KEY` env var in `wrangler.jsonc` (requires deploy
     to change).
4. Existing deployed worker: keep it and iterate, or tear down and rebuild
   clean? Ask before deleting anything remote.

## UI plan

One static page, one question per screen, keyboard-first.

Flow:
1. **Access screen** only when gate is on and visitor is not an owner.
   - Single key input. Enter submits.
   - Invalid/expired/exhausted key shows inline error and stays on step.
2. **URL screen**
   - "What are we shortening?" large borderless input, autofocus.
   - Enter validates `http(s)` URL and advances. Inline error for invalid URL.
3. **Slug screen** (optional)
   - "Want a custom ending?" with live preview `hi.kuyacarlo.dev/<slug>`.
   - Enter on empty = random 6-character slug. Visible skip hint.
4. **Result screen**
   - Big short URL, copy button, "Shorten another" button, click count if kept.

Visual:
- Warm off-white background, one dark ink color, one accent, large quiet type.
- No neon glow, no decorative fluff, no nested cards.
- Thin progress bar, small keyboard hints, CSS-only transitions.
- Responsive; honors `prefers-color-scheme`.

## Access model plan

- Owners (`p1/p2`) enter the admin token once in the UI. Skip the key screen
  while valid. A small lock/sign-out action clears the stored token.
- Guests (`p3`) need a valid guest key when the gate is on.
- Guest keys are created by owners, shown once in plaintext, stored hashed
  (SHA-256) in D1.
- Key metadata: label, max uses, expiry, disabled flag. Revocation is immediate.
- `POST /api/links` accepts either the owner token or a valid guest key in
  `Authorization: Bearer ...`.
- Links optionally record the creating key label/id.
- Public `GET /api/config` returns UI flags such as `requireKey`.
- Admin-only endpoints:
  - `POST /api/keys` -> create key, return plaintext once.
  - `GET /api/keys` -> list metadata, never the secret.
  - `DELETE /api/keys/:id` -> revoke.
  - Toggle gate endpoint if stored in D1.

Suggested schema addition:
```sql
CREATE TABLE access_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```
Plus settings storage if the gate toggle lives in D1.
If owner token stays the same `ADMIN_TOKEN`, no new secret is needed for
owners.

## Serving shape

- UI lives in `public/` (`index.html`, `style.css`, `app.js`) served with
  Workers Static Assets.
- Same Worker handles `/api/*` and `/:slug`.
- Reserve UI file paths (`app.js`, `style.css`, `index.html`) in the slug
  reserved list so assets cannot shadow links.
- No framework build step, no extra runtime dependencies.

## Build order

1. Migration: `access_keys` (+ settings if D1 gate toggle).
2. Auth helper: owner token OR guest key; update `POST /api/links`.
3. Admin key endpoints + config endpoint.
4. Static UI: four screens, copy result, owner token entry/sign-out.
5. Local verification with `wrangler dev` + curl/browser:
   - owner flow without key
   - guest key valid / invalid / expired / exhausted / revoked
   - gate off
   - URL validation errors
   - custom slug collision
   - redirect + click count
6. Remote deploy only after explicit user go-ahead. Then remote smoke test.

## Environment / deploy notes

- Wrangler must target the `magallanes` account. Old profile OAuth is expired;
  the working path is the active `~/.wrangler/config/default.toml` OAuth token
  plus the account id env var:
  ```sh
  export CLOUDFLARE_ACCOUNT_ID=04a311dd63265e896ca15a8e8124f144
  ```
- Use local wrangler from `node_modules` via pnpm scripts.
- `compatibility_date` is `2026-12-04` because the installed workerd binary
  rejects anything newer. Do not bump past the runtime's supported date.
- `pnpm deploy` is intercepted by pnpm; use `pnpm run deploy`.
- `pnpm` 10 blocks lifecycle scripts by default; `package.json` has
  `pnpm.onlyBuiltDependencies: ["esbuild", "workerd"]`.
- Local admin token is in `.dev.vars`; production token is a Worker secret.
  Never print or commit the token.
- Rollback if needed: delete Worker `hi-shortener`, D1 database
  `hi-shortener-db`, and the `hi` DNS record / custom domain. Only on explicit
  user instruction.
- Existing project README already covers base endpoints and commands; update
  it when the UI and key API land.
