// Codex d'entités (R1) : CRUD, liens, images, extraction assistée en
// brouillon puis validation en lot, et cascade à la suppression de la bible.

import { env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicRequest,
  mockAnthropicError,
  mockAnthropicText,
} from "./anthropic-mock";
import { cleanFields, completeness } from "../src/codex/kinds";
import { mergeEntries, parseExtraction } from "../src/codex/extract";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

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

async function createBible(cookie: string, markdown: string): Promise<string> {
  const res = await SELF.fetch(`${BASE}/api/bibles`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ markdown }),
  });
  return ((await res.json()) as { id: string }).id;
}

function api(cookie: string, path: string, method = "GET", body?: unknown): Promise<Response> {
  return SELF.fetch(`${BASE}/api/bibles${path}`, {
    method,
    headers: body === undefined ? { cookie } : { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

interface Entry {
  id: string;
  kind: string;
  name: string;
  aliases: string[];
  summary: string;
  fields: Record<string, string | string[]>;
  image_url: string | null;
  status: string;
  completeness: number;
}

describe("kinds : champs propres au type", () => {
  it("ne garde que les champs connus, nettoyés, et coupe les listes en lignes", () => {
    expect(
      cleanFields("character", {
        motivation: "  Venger son frère ",
        voice: "",
        inconnu: "x",
        role: 12,
      }),
    ).toEqual({ motivation: "Venger son frère" });
    expect(cleanFields("quest", { objectives: "Trouver le gué\n\nPasser le col" })).toEqual({
      objectives: ["Trouver le gué", "Passer le col"],
    });
  });

  it("mesure la complétude sur le résumé et les champs du type", () => {
    expect(completeness("item", "", {})).toBe(0);
    expect(completeness("item", "Une lame.", { origin: "Forgée au nord" })).toBeCloseTo(2 / 3);
  });
});

describe("CRUD /api/bibles/:id/codex", () => {
  it("crée, lit, modifie et supprime une entrée", async () => {
    const cookie = await login("codex-crud@example.com");
    const bibleId = await createBible(cookie, "# Marches\n\nLe gué.");

    const created = await api(cookie, `/${bibleId}/codex`, "POST", {
      kind: "location",
      name: "  Le Gué gris ",
      aliases: ["le gué", "Le Gué gris", "gué du nord"],
      summary: "Seul passage sûr du fleuve.",
      fields: { ambiance: "Brume et cris d'oiseaux", details: ["Une stèle", ""], role: "x" },
    });
    expect(created.status).toBe(201);
    const { entry } = (await created.json()) as { entry: Entry };
    expect(entry).toMatchObject({
      kind: "location",
      name: "Le Gué gris",
      aliases: ["le gué", "gué du nord"],
      status: "canon",
      fields: { ambiance: "Brume et cris d'oiseaux", details: ["Une stèle"] },
    });
    expect(entry.completeness).toBeCloseTo(0.75);

    const list = (await (await api(cookie, `/${bibleId}/codex`)).json()) as {
      kinds: Array<{ kind: string }>;
      entries: Entry[];
    };
    expect(list.kinds.map((k) => k.kind)).toContain("quest");
    expect(list.entries).toHaveLength(1);

    // Changer de type ne garde que les champs compatibles.
    const patched = await api(cookie, `/${bibleId}/codex/${entry.id}`, "PATCH", {
      kind: "character",
      name: "Gué",
    });
    const after = ((await patched.json()) as { entry: Entry }).entry;
    expect(after.kind).toBe("character");
    expect(after.fields).toEqual({});
    expect(after.summary).toBe("Seul passage sûr du fleuve.");

    const del = await api(cookie, `/${bibleId}/codex/${entry.id}`, "DELETE");
    expect(del.status).toBe(200);
    const empty = (await (await api(cookie, `/${bibleId}/codex`)).json()) as { entries: Entry[] };
    expect(empty.entries).toHaveLength(0);
  });

  it("refuse un type ou un nom invalide", async () => {
    const cookie = await login("codex-invalid@example.com");
    const bibleId = await createBible(cookie, "# X\n\nY.");
    const badKind = await api(cookie, `/${bibleId}/codex`, "POST", { kind: "dragon", name: "A" });
    expect(badKind.status).toBe(400);
    expect(await badKind.json()).toEqual({ error: "invalid_kind" });
    const badName = await api(cookie, `/${bibleId}/codex`, "POST", { kind: "item", name: "  " });
    expect(await badName.json()).toEqual({ error: "invalid_name" });
  });

  it("n'expose pas le codex d'une bible à un autre compte", async () => {
    const owner = await login("codex-owner@example.com");
    const intruder = await login("codex-intruder@example.com");
    const bibleId = await createBible(owner, "# Privé\n\nSecret.");
    const res = await api(intruder, `/${bibleId}/codex`);
    expect(res.status).toBe(404);
  });
});

describe("liens et images", () => {
  it("relie deux entrées, refuse les doublons, et nettoie les liens à la suppression", async () => {
    const cookie = await login("codex-links@example.com");
    const bibleId = await createBible(cookie, "# Royaume\n\nTexte.");
    const make = async (kind: string, name: string) =>
      ((await (await api(cookie, `/${bibleId}/codex`, "POST", { kind, name })).json()) as { entry: Entry })
        .entry.id;
    const king = await make("character", "Théoden");
    const hall = await make("location", "Edoras");

    const link = await api(cookie, `/${bibleId}/codex/links`, "POST", {
      from_id: king,
      to_id: hall,
      relation: "règne sur",
    });
    expect(link.status).toBe(201);
    const dup = await api(cookie, `/${bibleId}/codex/links`, "POST", {
      from_id: king,
      to_id: hall,
      relation: "règne sur",
    });
    expect(dup.status).toBe(409);
    const self = await api(cookie, `/${bibleId}/codex/links`, "POST", { from_id: king, to_id: king });
    expect(self.status).toBe(400);

    await api(cookie, `/${bibleId}/codex/${hall}`, "DELETE");
    const { links } = (await (await api(cookie, `/${bibleId}/codex`)).json()) as { links: unknown[] };
    expect(links).toHaveLength(0);
  });

  it("enregistre, sert et retire l'image d'une entrée", async () => {
    const cookie = await login("codex-image@example.com");
    const bibleId = await createBible(cookie, "# Galerie\n\nTexte.");
    const { entry } = (await (
      await api(cookie, `/${bibleId}/codex`, "POST", { kind: "character", name: "Éowyn" })
    ).json()) as { entry: Entry };

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const form = new FormData();
    form.append("file", new File([png], "portrait.png", { type: "image/png" }));
    const put = await SELF.fetch(`${BASE}/api/bibles/${bibleId}/codex/${entry.id}/image`, {
      method: "PUT",
      headers: { cookie },
      body: form,
    });
    expect(put.status).toBe(200);
    const withImage = ((await put.json()) as { entry: Entry }).entry;
    expect(withImage.image_url).toMatch(new RegExp(`/codex/${entry.id}/image\\?v=\\d+$`));

    const served = await SELF.fetch(`${BASE}${withImage.image_url}`, { headers: { cookie } });
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(png);

    const text = new FormData();
    text.append("file", new File(["x"], "notes.txt", { type: "text/plain" }));
    const refused = await SELF.fetch(`${BASE}/api/bibles/${bibleId}/codex/${entry.id}/image`, {
      method: "PUT",
      headers: { cookie },
      body: text,
    });
    expect(await refused.json()).toEqual({ error: "unsupported_type" });

    const removed = await api(cookie, `/${bibleId}/codex/${entry.id}/image`, "DELETE");
    expect(((await removed.json()) as { entry: Entry }).entry.image_url).toBeNull();
    const row = await env.DB.prepare(`SELECT image_r2_key FROM codex_entries WHERE id = ?`)
      .bind(entry.id)
      .first<{ image_r2_key: string | null }>();
    expect(row?.image_r2_key).toBeNull();
  });
});

describe("extraction assistée", () => {
  const chunk = [
    { id: "s1", title: "Lieux", content_md: "…" },
    { id: "s2", title: "Gens", content_md: "…" },
  ];

  it("valide la sortie du modèle et ignore les entrées invalides", () => {
    const entries = parseExtraction(
      JSON.stringify({
        entries: [
          {
            kind: "character",
            name: "Théoden",
            aliases: ["le roi", "Théoden"],
            summary: "Roi du Rohan.",
            fields: [
              { key: "role", value: "Roi" },
              { key: "inconnu", value: "x" },
            ],
            links: [{ target: "Edoras", relation: "règne sur" }],
            source: 1,
          },
          { kind: "dragon", name: "Smaug", aliases: [], summary: "", fields: [], links: [], source: 0 },
          { kind: "item", name: "  ", aliases: [], summary: "", fields: [], links: [], source: 0 },
        ],
      }),
      chunk,
    );
    expect(entries).toEqual([
      {
        kind: "character",
        name: "Théoden",
        aliases: ["le roi"],
        summary: "Roi du Rohan.",
        fields: { role: "Roi" },
        links: [{ target: "Edoras", relation: "règne sur" }],
        source_id: "s2",
      },
    ]);
  });

  it("fusionne les doublons d'un paquet à l'autre", () => {
    const base = { kind: "location" as const, links: [], source_id: null };
    const merged = mergeEntries([
      [{ ...base, name: "Edoras", aliases: [], summary: "", fields: { ambiance: "Vent" } }],
      [{ ...base, name: "edoras", aliases: ["la cité d'or"], summary: "Capitale.", fields: { dangers: "Aucun", ambiance: "Autre" } }],
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      name: "Edoras",
      aliases: ["la cité d'or"],
      summary: "Capitale.",
      fields: { ambiance: "Vent", dangers: "Aucun" },
    });
  });

  it("crée des brouillons reliés, ignore les noms déjà connus, puis valide en lot", async () => {
    const cookie = await login("codex-extract@example.com");
    const bibleId = await createBible(
      cookie,
      "# Rohan\n\n## Lieux\nEdoras, capitale.\n\n## Personnages\nThéoden règne sur Edoras. Éomer le sert.",
    );
    await api(cookie, `/${bibleId}/codex`, "POST", { kind: "character", name: "Éomer" });

    mockAnthropicText(
      JSON.stringify({
        entries: [
          { kind: "location", name: "Edoras", aliases: [], summary: "Capitale du Rohan.", fields: [], links: [], source: 0 },
          {
            kind: "character",
            name: "Théoden",
            aliases: [],
            summary: "Roi du Rohan.",
            fields: [{ key: "role", value: "Roi" }],
            links: [
              { target: "Edoras", relation: "règne sur" },
              { target: "Éomer", relation: "commande" },
              { target: "Inconnu", relation: "craint" },
            ],
            source: 0,
          },
          { kind: "character", name: "éomer", aliases: [], summary: "Doublon.", fields: [], links: [], source: 0 },
        ],
      }),
    );
    const res = await api(cookie, `/${bibleId}/codex/extract`, "POST");
    expect(res.status).toBe(200);
    const out = (await res.json()) as { created: number; skipped: number; entries: Entry[]; links: unknown[] };
    expect(out.created).toBe(2);
    expect(out.skipped).toBe(1);
    expect(out.entries.every((e) => e.status === "draft")).toBe(true);
    expect(out.links).toHaveLength(2);

    const req = lastAnthropicRequest()!;
    expect(req.model).toBe("claude-haiku-5-5");
    expect(req.output_config).toMatchObject({ effort: "low", format: { type: "json_schema" } });

    const edoras = out.entries.find((e) => e.name === "Edoras")!;
    const theoden = out.entries.find((e) => e.name === "Théoden")!;
    const review = await api(cookie, `/${bibleId}/codex/review`, "POST", {
      accept: [theoden.id],
      reject: [edoras.id],
    });
    expect(await review.json()).toEqual({ accepted: 1, rejected: 1 });

    const after = (await (await api(cookie, `/${bibleId}/codex`)).json()) as {
      entries: Entry[];
      links: Array<{ from_id: string; to_id: string }>;
    };
    expect(after.entries.map((e) => [e.name, e.status]).sort()).toEqual([
      ["Théoden", "canon"],
      ["Éomer", "canon"],
    ]);
    // Le lien vers l'entrée écartée est parti avec elle.
    expect(after.links).toHaveLength(1);
  });
});

describe("extraction : clé refusée", () => {
  it("signale une clé invalide plutôt qu'un échec à réessayer", async () => {
    const cookie = await login("codex-badkey@example.com");
    const bibleId = await createBible(cookie, "# Clé\n\nTexte.");
    mockAnthropicError(401, "invalid x-api-key");
    const res = await api(cookie, `/${bibleId}/codex/extract`, "POST");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "ai_key_invalid" });
  });
});

describe("suppression de la bible", () => {
  it("emporte le codex et ses liens", async () => {
    const cookie = await login("codex-cascade@example.com");
    const bibleId = await createBible(cookie, "# Éphémère\n\nTexte.");
    const a = ((await (await api(cookie, `/${bibleId}/codex`, "POST", { kind: "item", name: "Lame" })).json()) as { entry: Entry }).entry;
    const b = ((await (await api(cookie, `/${bibleId}/codex`, "POST", { kind: "character", name: "Porteur" })).json()) as { entry: Entry }).entry;
    await api(cookie, `/${bibleId}/codex/links`, "POST", { from_id: b.id, to_id: a.id, relation: "porte" });

    const del = await api(cookie, `/${bibleId}`, "DELETE");
    expect(del.status).toBe(200);
    const left = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM codex_entries WHERE bible_id = ?1) AS e,
              (SELECT COUNT(*) FROM codex_links WHERE bible_id = ?1) AS l`,
    )
      .bind(bibleId)
      .first<{ e: number; l: number }>();
    expect(left).toEqual({ e: 0, l: 0 });
  });
});
