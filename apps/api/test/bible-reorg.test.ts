// Réorganisation d'une bible pour la v2 (R5) : l'IA range des blocs, le texte
// est déplacé mot pour mot, la sauvegarde permet d'annuler.

import { SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { assertAnthropicMockConsumed, installAnthropicMock, lastAnthropicPrompt, mockAnthropicText } from "./anthropic-mock";
import { buildNodes, buildReorg, parseLead } from "../src/bibles/reorg";
import type { SectionRow } from "../src/bibles/sections";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

const section = (id: string, title: string, content_md: string): SectionRow => ({
  id,
  bible_id: "b",
  title,
  content_md,
  is_base: 0,
  axis: null,
  sort_order: 0,
  updated_at: 0,
  parent_id: null,
  kind: "section",
});

const GARDIENS = [
  "### 6.1 Fonctionnement",
  "",
  "Six places, jamais plus.",
  "",
  "### Fiches des Gardiens",
  "",
  "**Jeanne** — fondatrice de l'ordre. Monture : lion bleu.",
  "",
  "**L'Impatient** *(nom à trouver)* — armure verte.",
  "",
  "> Piste : pourquoi est-il pressé ?",
  "",
  "**Auk** — vampire, membre du trio.",
].join("\n");

const PERSOS = ["### Djinn", "", "Statut.", "", "#### Parcours", "", "Le village."].join("\n");

describe("blocs d'une bible", () => {
  it("reconnaît les paragraphes-fiches, pas les étiquettes en gras", () => {
    expect(parseLead("**Auk** — vampire, membre du trio.")).toEqual({ title: "Auk", body: "vampire, membre du trio." });
    expect(parseLead("**L'Impatient** *(nom à trouver)* — armure verte.")).toEqual({
      title: "L'Impatient *(nom à trouver)*",
      body: "armure verte.",
    });
    expect(parseLead("**G4 — L'Impatient**\nCréature amphibienne.")).toEqual({ title: "G4 — L'Impatient", body: "Créature amphibienne." });
    expect(parseLead("**Statut :** mercenaire.")).toBeNull();
    expect(parseLead("**Et tout en haut, il y a les Gardiens.**")).toBeNull();
    expect(parseLead("**Maëlle** a grandi au phare.")).toBeNull();
  });

  it("découpe en arbre, la suite d'un paragraphe-fiche reste avec lui", () => {
    const nodes = buildNodes([section("g", "6. LES GARDIENS", GARDIENS)]);
    expect(nodes.map((n) => [n.kind, n.label, n.parent])).toEqual([
      ["heading", "6.1 Fonctionnement", null],
      ["heading", "Fiches des Gardiens", null],
      ["lead", "Jeanne", "b2"],
      ["lead", "L'Impatient (nom à trouver)", "b2"],
      ["lead", "Auk", "b2"],
    ]);
    expect(nodes[3].md).toContain("> Piste");
  });

  it("déplace mot pour mot, titre les fiches isolées, regroupe et garde les sous-parties", () => {
    const nodes = buildNodes([section("p", "Personnages", PERSOS), section("g", "6. LES GARDIENS", GARDIENS)]);
    const id = (label: string) => nodes.find((n) => n.label.startsWith(label))!.id;
    const built = buildReorg(nodes, {
      extra_sections: [],
      moves: [
        { id: id("Djinn"), section: "characters" },
        { id: id("6.1"), section: "factions", under: "Les Gardiens" },
        { id: id("Fiches des"), section: "factions", under: "Les Gardiens" },
        { id: id("Auk"), section: "characters" },
        { id: id("Jeanne"), section: "characters" },
      ],
    });
    expect(built.lost).toEqual([]);
    expect(built.added).toEqual([]);
    const get = (k: string) => built.sections.find((s) => s.key === k)!.content_md;
    expect(get("characters")).toBe(
      "### Djinn\n\nStatut.\n\n#### Parcours\n\nLe village.\n\n### Jeanne\n\nFondatrice de l'ordre. Monture : lion bleu.\n\n### Auk\n\nVampire, membre du trio.",
    );
    expect(get("factions")).toBe(
      "### Les Gardiens\n\n#### 6.1 Fonctionnement\n\nSix places, jamais plus.\n\n#### Fiches des Gardiens\n\n**L'Impatient** *(nom à trouver)* — armure verte.\n\n> Piste : pourquoi est-il pressé ?",
    );
    // Rangée explicitement à côté de son parent, une fiche devient quand même un bloc.
    const same = buildReorg(nodes, {
      extra_sections: [],
      moves: [
        { id: id("Fiches des"), section: "characters" },
        { id: id("Auk"), section: "characters" },
      ],
    });
    expect(same.sections.find((s) => s.key === "characters")!.content_md).toContain("\n\n### Auk\n\nVampire");
    expect(same.lost).toEqual([]);
    // Socle v2 complet, même vide.
    expect(built.sections.map((s) => s.key)).toContain("chronology");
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

describe("routes de réorganisation", () => {
  it("propose, prévisualise, applique, puis annule", async () => {
    const cookie = await login("reorg@example.com");
    const md = `# Witch\n\n## Personnages\n\n${PERSOS}\n\n## 6. LES GARDIENS\n\n${GARDIENS}`;
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: md })).json()) as { id: string }).id;
    const status = (await (await api(cookie, `/bibles/${bibleId}/reorg`)).json()) as { needed: boolean; backup_at: number | null };
    expect(status).toMatchObject({ needed: true, backup_at: null });

    // L'IA range : elle ne cite que des identifiants de blocs.
    mockAnthropicText(
      JSON.stringify({
        extra_sections: [],
        moves: [
          { id: "b1", section: "characters", under: null },
          { id: "b3", section: "factions", under: "Les Gardiens" },
          { id: "b4", section: "factions", under: "Les Gardiens" },
          { id: "b7", section: "characters", under: null },
          { id: "b99", section: "characters", under: null },
        ],
      }),
    );
    const res = await api(cookie, `/bibles/${bibleId}/reorg/plan`, "POST");
    expect(res.status).toBe(200);
    expect(lastAnthropicPrompt()).toContain("b7 [fiche] Auk");
    const planned = (await res.json()) as {
      key: string;
      nodes: Array<{ id: string; label: string }>;
      plan: { moves: Array<{ id: string; section: string; under: string | null }>; extra_sections: [] };
      preview: { safe: boolean; sections: Array<{ key: string; headings: Array<{ text: string }> }> };
    };
    expect(planned.plan.moves.map((m) => m.id)).not.toContain("b99");
    expect(planned.preview.safe).toBe(true);
    expect(planned.preview.sections.find((s) => s.key === "characters")!.headings.map((h) => h.text)).toEqual([
      "Djinn",
      "Parcours",
      "Auk",
    ]);

    // L'auteur envoie aussi Jeanne chez les personnages.
    const plan = { ...planned.plan, moves: [...planned.plan.moves, { id: "b5", section: "characters", under: null }] };
    const prev = (await (await api(cookie, `/bibles/${bibleId}/reorg/preview`, "POST", { key: planned.key, plan })).json()) as {
      preview: { sections: Array<{ key: string; headings: Array<{ text: string }> }> };
    };
    expect(prev.preview.sections.find((s) => s.key === "characters")!.headings.map((h) => h.text)).toContain("Jeanne");
    expect((await api(cookie, `/bibles/${bibleId}/reorg/apply`, "POST", { key: "périmée", plan })).status).toBe(409);

    const applied = await api(cookie, `/bibles/${bibleId}/reorg/apply`, "POST", { key: planned.key, plan });
    expect(applied.status).toBe(200);
    const after = (await (await api(cookie, `/bibles/${bibleId}/sections`)).json()) as { sections: Array<{ title: string; content_md: string }> };
    const persos = after.sections.find((s) => s.title === "Personnages")!;
    expect(persos.content_md).toContain("### Jeanne\n\nFondatrice de l'ordre.");
    expect(after.sections.map((s) => s.title)).not.toContain("6. LES GARDIENS");
    const bible = (await (await api(cookie, `/bibles/${bibleId}`)).json()) as { canon_md: string };
    expect(bible.canon_md).toContain("### Les Gardiens");
    expect(((await (await api(cookie, `/bibles/${bibleId}/reorg`)).json()) as { needed: boolean }).needed).toBe(false);

    // Annuler remet les sections d'avant, à l'identique.
    expect((await api(cookie, `/bibles/${bibleId}/reorg/undo`, "POST")).status).toBe(200);
    const back = (await (await api(cookie, `/bibles/${bibleId}/sections`)).json()) as { sections: Array<{ title: string; content_md: string }> };
    expect(back.sections.find((s) => s.title === "6. LES GARDIENS")!.content_md).toBe(GARDIENS);
    expect((await api(cookie, `/bibles/${bibleId}/reorg/undo`, "POST")).status).toBe(404);

    const other = await login("reorg-autre@example.com");
    expect((await api(other, `/bibles/${bibleId}/reorg`)).status).toBe(404);
  });
});
