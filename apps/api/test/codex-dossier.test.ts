// Dossier d'une fiche (R5) : ses passages dans la bible, retrouvés par titre,
// réécrits en place, créés quand il n'y en a pas — le canon suit.

import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { defaultSection, findMentions, findPassages, replacePassage, headingsOf } from "../src/codex/dossier";
import type { SectionRow } from "../src/bibles/sections";

const BASE = "http://loreforge.test";

const section = (id: string, title: string, content_md: string, over: Partial<SectionRow> = {}): SectionRow => ({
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
  ...over,
});

const PERSONNAGES = [
  "### 10. PERSONNAGES",
  "",
  "Intro.",
  "",
  "### Djinn",
  "",
  "#### Parcours",
  "",
  "Recueillie par le trio.",
  "",
  "#### Nœuds à exploiter",
  "",
  "- Sa dette",
  "",
  "### L'Inquisiteur *(le Soleil)*",
  "",
  "Il traque.",
  "",
  "### Agent 0",
  "",
  "Origine inconnue.",
].join("\n");

const GARDIENS = ["### 6.1 Fonctionnement", "", "Six places.", "", "### Fiches des Gardiens", "", "**G4 — L'Impatient**"].join("\n");

describe("passages d'une fiche", () => {
  const sections = [section("s1", "Personnages", PERSONNAGES), section("s2", "6. LES GARDIENS", GARDIENS)];

  it("prend le titre au nom de la fiche et tout ce qu'il couvre", () => {
    const [p] = findPassages({ name: "Djinn", aliases: [] }, sections);
    expect(p.heading).toBe("Djinn");
    expect(p.exact).toBe(true);
    expect(p.content_md).toContain("#### Parcours");
    expect(p.content_md).toContain("- Sa dette");
    expect(p.content_md).not.toContain("Inquisiteur");
  });

  it("reconnaît un alias entre parenthèses et une section numérotée", () => {
    expect(findPassages({ name: "Le Soleil", aliases: [] }, sections)[0]?.heading).toBe("L'Inquisiteur (le Soleil)");
    const g = findPassages({ name: "Gardiens", aliases: [] }, sections);
    // La section entière ; son « Fiches des Gardiens » y est déjà, pas en double.
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ heading: null, section_title: "6. LES GARDIENS", exact: true });
  });

  it("ne confond pas un nom avec un morceau de mot", () => {
    expect(findPassages({ name: "Agen", aliases: [] }, sections)).toEqual([]);
    expect(findPassages({ name: "Agent 0", aliases: [] }, sections)[0]?.content_md).toBe("### Agent 0\n\nOrigine inconnue.");
  });

  it("relève ailleurs les seuls items et lignes qui la nomment", () => {
    const md = "### Ailleurs\n\n- Djinn ment\n- Rien\n\n| Qui | Quoi |\n|---|---|\n| Djinn | dette |\n| Autre | x |\n\nUn paragraphe sur Djinn.";
    const s = [section("s1", "Personnages", PERSONNAGES), section("s3", "Notes", md)];
    const djinn = { name: "Djinn", aliases: [] };
    const m = findMentions(djinn, s, findPassages(djinn, s));
    expect(m.map((x) => x.excerpt)).toEqual(["- Djinn ment", "| Qui | Quoi |\n|---|---|\n| Djinn | dette |", "Un paragraphe sur Djinn."]);
    expect(m[0]).toMatchObject({ section_title: "Notes", heading: "Ailleurs" });
  });

  it("propose la section qui parle le plus de l'entité, avant celle d'où vient la fiche", () => {
    const s = [section("c", "Cosmologie", "x", { axis: "cosmology" }), section("p", "Personnages", "x", { axis: "characters" }), section("g", "6. LES GARDIENS", "x")];
    expect(defaultSection("character", s, "c")?.id).toBe("c");
    expect(defaultSection("character", s, "c", [{ section_id: "g" }, { section_id: "g" }, { section_id: "c" }])?.id).toBe("g");
    expect(defaultSection("character", s, null)?.id).toBe("p");
  });

  it("ignore les titres dans un bloc de code", () => {
    expect(headingsOf("```\n# pas un titre\n```\n## Vrai")).toEqual([{ line: 3, level: 2, text: "Vrai" }]);
  });

  it("remplace un passage seulement s'il est encore là, une seule fois", () => {
    expect(replacePassage("a\n\n### X\n\nb\n\n### Y", "### X\n\nb", "### X\n\nc")).toBe("a\n\n### X\n\nc\n\n### Y");
    expect(replacePassage("tout", "tout", "neuf")).toBe("neuf");
    expect(replacePassage("a b a", "a", "z")).toBeNull();
    expect(replacePassage("a", "disparu", "z")).toBeNull();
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

interface Dossier {
  passages: Array<{ section_id: string; heading: string | null; content_md: string }>;
  sections: Array<{ id: string; title: string }>;
  default_section_id: string | null;
}

describe("routes du dossier", () => {
  it("lit, réécrit en place, refuse un passage périmé, et le canon suit", async () => {
    const cookie = await login("dossier@example.com");
    const md = `# Witchpunk\n\n## Personnages\n\n${PERSONNAGES}\n\n## Géographie & lieux\n\nRien encore.`;
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: md })).json()) as { id: string }).id;
    const { entry } = (await (await api(cookie, `/bibles/${bibleId}/codex`, "POST", { kind: "character", name: "Djinn" })).json()) as { entry: { id: string } };
    const path = `/bibles/${bibleId}/codex/${entry.id}/dossier`;

    const d = (await (await api(cookie, path)).json()) as Dossier;
    expect(d.passages).toHaveLength(1);
    const p = d.passages[0];
    expect(p.heading).toBe("Djinn");

    const edited = p.content_md.replace("Recueillie par le trio.", "Recueillie par le trio, à neuf ans.");
    const put = await api(cookie, path, "PUT", { section_id: p.section_id, original_md: p.content_md, content_md: edited });
    expect(put.status).toBe(200);
    expect(((await put.json()) as Dossier).passages[0].content_md).toContain("à neuf ans");

    // Le même original, désormais périmé : conflit, rien d'écrasé.
    expect((await api(cookie, path, "PUT", { section_id: p.section_id, original_md: p.content_md, content_md: "### Djinn\n\nécrasé" })).status).toBe(409);

    const bible = (await (await api(cookie, `/bibles/${bibleId}`)).json()) as { canon_md: string };
    expect(bible.canon_md).toContain("à neuf ans");
    expect(bible.canon_md).toContain("### Agent 0");
    expect(bible.canon_md).not.toContain("écrasé");
  });

  it("écrit un premier passage dans la section proposée pour le type", async () => {
    const cookie = await login("dossier-neuf@example.com");
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: "# Monde\n\n## Personnages\n\nDes gens.\n\n## Géographie & lieux\n\nDes lieux." })).json()) as { id: string }).id;
    const { entry } = (await (await api(cookie, `/bibles/${bibleId}/codex`, "POST", { kind: "location", name: "Nagi-Teï" })).json()) as { entry: { id: string } };
    const path = `/bibles/${bibleId}/codex/${entry.id}/dossier`;

    const d = (await (await api(cookie, path)).json()) as Dossier;
    expect(d.passages).toEqual([]);
    const target = d.sections.find((s) => s.id === d.default_section_id);
    expect(target?.title).toMatch(/Géographie/);

    expect((await api(cookie, path, "POST", { section_id: d.default_section_id, content_md: "  " })).status).toBe(400);
    const res = await api(cookie, path, "POST", { section_id: d.default_section_id, content_md: "#### Ambiance\n\nUne île de brume." });
    expect(res.status).toBe(201);
    const after = (await res.json()) as Dossier;
    expect(after.passages[0].content_md).toBe("### Nagi-Teï\n\n#### Ambiance\n\nUne île de brume.");

    const other = await login("dossier-autre@example.com");
    expect((await api(other, path)).status).toBe(404);
  });
});
