interface Env {
  DB: D1Database;
  ADMIN_TOKEN: string;
}

const RESERVED = new Set(["api", "favicon.ico", "robots.txt", "health"]);
const SLUG_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

function json(data: unknown, status = 200): Response {
  return Response.json(data, { status });
}

function text(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

function authorized(request: Request, env: Env): boolean {
  if (!env.ADMIN_TOKEN) return false;
  return request.headers.get("Authorization") === `Bearer ${env.ADMIN_TOKEN}`;
}

function makeSlug(length = 6): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

function parseUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function createLink(request: Request, env: Env, origin: string): Promise<Response> {
  if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);

  let body: { url?: unknown; slug?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid JSON" }, 400);
  }

  const url = parseUrl(body.url);
  if (!url) return json({ error: "url must be an http(s) URL" }, 400);

  let slug: string;
  if (body.slug !== undefined) {
    if (
      typeof body.slug !== "string" ||
      !SLUG_RE.test(body.slug) ||
      RESERVED.has(body.slug.toLowerCase())
    ) {
      return json(
        { error: "slug must match [A-Za-z0-9_-]{1,64} and not be reserved" },
        400,
      );
    }
    slug = body.slug;
  } else {
    slug = makeSlug();
  }

  const attempts = body.slug === undefined ? 5 : 1;
  for (let i = 0; i < attempts; i++) {
    const result = await env.DB.prepare(
      "INSERT OR IGNORE INTO links (slug, url) VALUES (?, ?)",
    )
      .bind(slug, url)
      .run();

    if (result.meta.changes === 1) {
      return json(
        { slug, url, short_url: `${origin}/${slug}`, clicks: 0 },
        201,
      );
    }
    if (body.slug !== undefined) return json({ error: "slug already exists" }, 409);
    slug = makeSlug();
  }

  return json({ error: "could not generate a unique slug" }, 500);
}

async function listLinks(request: Request, env: Env, origin: string): Promise<Response> {
  if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
  const { results } = await env.DB.prepare(
    "SELECT slug, url, clicks, created_at FROM links ORDER BY created_at DESC, slug ASC",
  ).all<{ slug: string; url: string; clicks: number; created_at: string }>();

  return json({
    links: results.map((row) => ({
      ...row,
      short_url: `${origin}/${row.slug}`,
    })),
  });
}

async function deleteLink(request: Request, env: Env, slug: string): Promise<Response> {
  if (!authorized(request, env)) return json({ error: "unauthorized" }, 401);
  const result = await env.DB.prepare("DELETE FROM links WHERE slug = ?").bind(slug).run();
  if (result.meta.changes === 0) return json({ error: "not found" }, 404);
  return new Response(null, { status: 204 });
}

async function redirect(slug: string, env: Env): Promise<Response> {
  const row = await env.DB.prepare("SELECT url FROM links WHERE slug = ?")
    .bind(slug)
    .first<{ url: string }>();
  if (!row) return text("Not found", 404);

  await env.DB.prepare("UPDATE links SET clicks = clicks + 1 WHERE slug = ?").bind(slug).run();
  return new Response(null, {
    status: 302,
    headers: { Location: row.url, "Cache-Control": "no-store" },
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/links") {
      if (request.method === "POST") return createLink(request, env, url.origin);
      if (request.method === "GET") return listLinks(request, env, url.origin);
      return json({ error: "method not allowed" }, 405);
    }

    if (pathname.startsWith("/api/links/")) {
      if (request.method === "DELETE") {
        return deleteLink(request, env, pathname.slice("/api/links/".length));
      }
      return json({ error: "method not allowed" }, 405);
    }

    if (pathname === "/") return text("hi.kuyacarlo.dev\n");

    if (request.method !== "GET" && request.method !== "HEAD") {
      return text("Method not allowed", 405);
    }

    const slug = pathname.slice(1);
    if (!SLUG_RE.test(slug)) return text("Not found", 404);
    return redirect(slug, env);
  },
} satisfies ExportedHandler<Env>;
