// GET /api/characters/:id/story — fiche, parties et propositions d'un personnage joué.
import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const BASE = "http://loreforge.test";

async function login(email: string): Promise<string> {
  const res = await SELF.fetch(`${BASE}/api/auth/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const { dev_link } = (await res.json()) as { dev_link: string };
  const cb = await SELF.fetch(dev_link, { redirect: "manual" });
  return (cb.headers.get("set-cookie") ?? "").split(";")[0];
}

const api = (cookie: string, path: string, method = "GET", body?: unknown) =>
  SELF.fetch(`${BASE}/api${path}`, {
    method,
    headers: body === undefined ? { cookie } : { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("GET /api/characters/:id/story", () => {
  it("rend la fiche, les résumés de parties et le sort des propositions ; fermé aux autres", async () => {
    const cookie = await login("story@example.com");
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: "# W\n\nUn monde." })).json()) as { id: string }).id;
    const user = await env.DB.prepare(`SELECT user_id FROM bibles WHERE id = ?`).bind(bibleId).first<{ user_id: string }>();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO characters (id, bible_id, user_id, name, sheet_json, created_at) VALUES ('yumi', ?, ?, 'Yumi', ?, ?)`,
      ).bind(bibleId, user!.user_id, JSON.stringify({ concept: "Videuse vampire" }), now),
      env.DB.prepare(
        `INSERT INTO game_sessions (id, bible_id, user_id, character_id, format, status, summary_md, created_at) VALUES ('g1', ?, ?, 'yumi', 'oneshot', 'finished', '## Résumé\n\nUne nuit au Voile.', ?)`,
      ).bind(bibleId, user!.user_id, now),
      env.DB.prepare(
        `INSERT INTO canon_proposals (id, session_id, bible_id, content_md, axis, status, created_at) VALUES ('p1', 'g1', ?, 'Nagi-Teï', 'lieu', 'accepted', ?)`,
      ).bind(bibleId, now),
    ]);

    const res = await api(cookie, "/characters/yumi/story");
    expect(res.status).toBe(200);
    const story = (await res.json()) as {
      character: { name: string; sheet: { concept: string } };
      bible: { id: string; owner: boolean };
      games: Array<{ summary_md: string }>;
      proposals: Array<{ status: string; content_md: string }>;
    };
    expect(story.character).toMatchObject({ name: "Yumi", sheet: { concept: "Videuse vampire" } });
    expect(story.bible).toMatchObject({ id: bibleId, owner: true });
    expect(story.games[0].summary_md).toContain("Une nuit au Voile.");
    expect(story.proposals).toEqual([expect.objectContaining({ status: "accepted", content_md: "Nagi-Teï" })]);

    const other = await login("story-other@example.com");
    expect((await api(other, "/characters/yumi/story")).status).toBe(404);
  });
});
