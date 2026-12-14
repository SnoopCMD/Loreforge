// Fusion de fiches (R5) : deux fiches pour une même chose n'en font plus
// qu'une, sans rien perdre — alias, textes, champs, liens, références.

import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { mergeRows } from "../src/codex/merge";
import type { EntryRow } from "../src/codex/db";

const BASE = "http://loreforge.test";

function row(p: Partial<EntryRow> & { id: string; name: string }): EntryRow {
  return {
    bible_id: "b",
    kind: "faction",
    aliases_json: "[]",
    summary: "",
    body_md: "",
    fields_json: "{}",
    image_r2_key: null,
    image_content_type: null,
    status: "draft",
    source_section_id: null,
    sort_order: 0,
    created_at: 1,
    updated_at: 1,
    ...p,
  };
}

describe("mergeRows", () => {
  it("garde la fiche choisie et complète avec les autres", () => {
    const out = mergeRows(
      [
        row({ id: "a", name: "Serpent Rouge", summary: "Clan fondé par Iki.", fields_json: JSON.stringify({ goal: "Protéger le quartier", resources: ["Des planques"] }) }),
        row({
          id: "b",
          name: "Clan du Serpent Rouge",
          aliases_json: JSON.stringify(["Les Serpents"]),
          summary: "Clan de résistance pendant la Libération.",
          body_md: "Fondé dans l'ombre.",
          fields_json: JSON.stringify({ goal: "Protéger le quartier", methods: "Embuscades", resources: ["des planques", "Un armurier"] }),
          status: "canon",
        }),
      ],
      "b",
      {},
      42,
    );
    expect(out.id).toBe("b");
    expect(out.name).toBe("Clan du Serpent Rouge");
    expect(JSON.parse(out.aliases_json)).toEqual(["Les Serpents", "Serpent Rouge"]);
    expect(out.summary).toBe("Clan de résistance pendant la Libération.");
    expect(out.body_md).toBe("Clan fondé par Iki.\n\nFondé dans l'ombre.");
    expect(JSON.parse(out.fields_json)).toEqual({
      goal: "Protéger le quartier",
      methods: "Embuscades",
      resources: ["des planques", "Un armurier"],
    });
    expect(out.status).toBe("canon");
    expect(out.updated_at).toBe(42);
  });

  it("change de type sans perdre les champs de l'autre type", () => {
    const out = mergeRows(
      [
        row({ id: "a", name: "Marché noir armé", kind: "concept", fields_json: JSON.stringify({ implications: "La milice s'arme." }) }),
        row({ id: "b", name: "Marché noir des sorciers", fields_json: JSON.stringify({ methods: "Ventes discrètes" }) }),
      ],
      "a",
      { kind: "faction", name: "Marché noir" },
    );
    expect(out.kind).toBe("faction");
    expect(out.name).toBe("Marché noir");
    expect(JSON.parse(out.aliases_json)).toEqual(["Marché noir armé", "Marché noir des sorciers"]);
    expect(JSON.parse(out.fields_json)).toEqual({ methods: "Ventes discrètes" });
    expect(out.body_md).toBe("**Conséquences** — La milice s'arme.");
    expect(out.status).toBe("draft");
  });
});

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

function api(cookie: string, path: string, method = "GET", body?: unknown): Promise<Response> {
  return SELF.fetch(`${BASE}/api${path}`, {
    method,
    headers: body === undefined ? { cookie } : { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("POST /codex/merge", () => {
  it("fusionne fiches, liens et références", async () => {
    const cookie = await login("fusion@example.com");
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: "# W\n\nTexte." })).json()) as { id: string }).id;
    const make = async (kind: string, name: string, summary = "") =>
      ((await (await api(cookie, `/bibles/${bibleId}/codex`, "POST", { kind, name, summary })).json()) as { entry: { id: string } }).entry.id;
    const a = await make("faction", "Serpent Rouge", "Clan fondé par Iki.");
    const b = await make("faction", "Clan du Serpent Rouge");
    const iki = await make("character", "Iki");
    for (const id of [a, b]) await api(cookie, `/bibles/${bibleId}/codex/${id}`, "PATCH", { status: "draft" });
    await api(cookie, `/bibles/${bibleId}/codex/links`, "POST", { from_id: iki, to_id: a, relation: "fonde" });
    await api(cookie, `/bibles/${bibleId}/codex/links`, "POST", { from_id: iki, to_id: b, relation: "fonde" });
    await api(cookie, `/bibles/${bibleId}/codex/links`, "POST", { from_id: a, to_id: b, relation: "même" });
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO moodboard_image_entries (image_id, entry_id, bible_id, created_at) VALUES ('img1', ?, ?, ?), ('img1', ?, ?, ?)`,
    )
      .bind(a, bibleId, now, b, bibleId, now)
      .run();

    // Garde-fous : au moins deux fiches, cible parmi elles, fiches de la bible.
    expect((await api(cookie, `/bibles/${bibleId}/codex/merge`, "POST", { ids: [a], into: a })).status).toBe(400);
    expect((await api(cookie, `/bibles/${bibleId}/codex/merge`, "POST", { ids: [a, b], into: iki })).status).toBe(400);
    expect((await api(cookie, `/bibles/${bibleId}/codex/merge`, "POST", { ids: [a, "nope"], into: a })).status).toBe(404);
    const other = await login("fusion-autre@example.com");
    expect((await api(other, `/bibles/${bibleId}/codex/merge`, "POST", { ids: [a, b], into: b })).status).toBe(404);

    const res = await api(cookie, `/bibles/${bibleId}/codex/merge`, "POST", { ids: [a, b], into: b });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { entry: { id: string; name: string; aliases: string[]; summary: string; status: string }; removed: string[] };
    expect(out.entry).toMatchObject({ id: b, name: "Clan du Serpent Rouge", aliases: ["Serpent Rouge"], summary: "Clan fondé par Iki.", status: "draft" });
    expect(out.removed).toEqual([a]);

    const codex = (await (await api(cookie, `/bibles/${bibleId}/codex`)).json()) as {
      entries: { id: string }[];
      links: { from_id: string; to_id: string; relation: string }[];
    };
    expect(codex.entries.map((e) => e.id).sort()).toEqual([b, iki].sort());
    expect(codex.links).toEqual([expect.objectContaining({ from_id: iki, to_id: b, relation: "fonde" })]);
    const refs = await env.DB.prepare(`SELECT entry_id FROM moodboard_image_entries WHERE bible_id = ?`).bind(bibleId).all();
    expect(refs.results).toEqual([{ entry_id: b }]);
  });
});
