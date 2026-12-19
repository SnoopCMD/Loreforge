// Routes d'administration, hors de l'application : derrière un jeton secret
// (ADMIN_TOKEN), sans cookie de joueur. Rien ici n'est offert dans l'interface.
//
// GET  /api/admin/sessions/:id/turns  — les tours d'une partie, abrégés
// POST /api/admin/sessions/:id/rewind — { keep } : revenir à la fin d'un tour

import { Hono } from "hono";
import type { Context } from "hono";
import type { AppEnv } from "../env";

export const admin = new Hono<AppEnv>();

/** Comparaison à temps constant : le jeton ne se devine pas octet par octet. */
function sameToken(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function authorized(c: Context<AppEnv>): boolean {
  const expected = c.env.ADMIN_TOKEN;
  const given = c.req.header("x-admin-token") ?? "";
  return Boolean(expected && expected.length >= 32 && sameToken(given, expected));
}

admin.use("*", async (c, next) => {
  // Sans jeton valide, ces routes n'existent pas.
  if (!authorized(c)) return c.json({ error: "not_found" }, 404);
  await next();
});

async function sessionStub(c: Context<AppEnv>): Promise<DurableObjectStub | null> {
  const id = c.req.param("id") ?? "";
  const row = await c.env.DB.prepare(`SELECT id FROM game_sessions WHERE id = ?`).bind(id).first<{ id: string }>();
  return row ? c.env.GAME_SESSIONS.get(c.env.GAME_SESSIONS.idFromString(row.id)) : null;
}

admin.get("/sessions/:id/turns", async (c) => {
  const stub = await sessionStub(c);
  if (!stub) return c.json({ error: "session_not_found" }, 404);
  return stub.fetch("https://do/admin/turns");
});

admin.post("/sessions/:id/rewind", async (c) => {
  const stub = await sessionStub(c);
  if (!stub) return c.json({ error: "session_not_found" }, 404);
  return stub.fetch("https://do/admin/rewind", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: await c.req.text(),
  });
});
