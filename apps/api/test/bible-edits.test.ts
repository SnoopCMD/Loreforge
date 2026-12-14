// Modifications ciblées de la bible (R5) : intégrer au bon endroit au lieu
// d'ajouter en fin de section, relire pour trouver doublons et contradictions,
// toujours avec un aperçu vérifié et une application tout-ou-rien.

import { env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyEdit, applyEdits, linkTargets, locate, normalizeLinks } from "../src/bibles/edits";
import type { SectionRow } from "../src/bibles/sections";
import { assertAnthropicMockConsumed, installAnthropicMock, lastAnthropicPrompt, mockAnthropicText } from "./anthropic-mock";

const BASE = "http://loreforge.test";
beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

const TEXT = "### Auk\n\nVampire, membre du trio.\nElle chasse seule.\n\n### Iki\n\nFondatrice du Serpent Rouge.";

describe("locate", () => {
  it("trouve un passage exact, ou en ignorant les sauts de ligne", () => {
    expect(locate(TEXT, "Vampire, membre du trio.")).toEqual({ start: 9, end: 33 });
    const loose = locate(TEXT, "membre du trio. Elle chasse");
    expect(loose).not.toBeNull();
    expect(TEXT.slice((loose as { start: number }).start, (loose as { end: number }).end)).toBe("membre du trio.\nElle chasse");
    expect(locate(TEXT, "### ")).toBe("ambiguous");
    expect(locate(TEXT, "absent")).toBeNull();
  });
});

describe("applyEdit", () => {
  it("remplace, supprime, insère après le paragraphe, ajoute en fin", () => {
    expect(applyEdit(TEXT, { section_id: "s", op: "replace", find: "Elle chasse seule.", text: "Elle chasse en meute.", reason: "" }).text).toContain(
      "membre du trio.\nElle chasse en meute.\n\n### Iki",
    );
    const del = applyEdit(TEXT, { section_id: "s", op: "replace", find: "### Iki\n\nFondatrice du Serpent Rouge.", text: "", reason: "" });
    expect(del.text).toBe("### Auk\n\nVampire, membre du trio.\nElle chasse seule.");
    expect(del.result.ok && del.result.preview.removed).toBe("### Iki\n\nFondatrice du Serpent Rouge.");
    expect(applyEdit(TEXT, { section_id: "s", op: "insert_after", find: "membre du trio", text: "Née à Salem.", reason: "" }).text).toBe(
      "### Auk\n\nVampire, membre du trio.\nElle chasse seule.\n\nNée à Salem.\n\n### Iki\n\nFondatrice du Serpent Rouge.",
    );
    expect(applyEdit(TEXT, { section_id: "s", op: "append", find: "", text: "### Jeanne\n\nLe trio.", reason: "" }).text).toMatch(/Rouge\.\n\n### Jeanne\n\nLe trio\.$/);
    expect(applyEdit(TEXT, { section_id: "s", op: "replace", find: "introuvable", text: "x", reason: "" }).result).toEqual({ ok: false, error: "not_found" });
  });

  it("enchaîne les modifications d'un plan, section par section", () => {
    const rows = [{ id: "a", kind: "section", content_md: TEXT, title: "Personnages" }] as SectionRow[];
    const out = applyEdits(rows, [
      { section_id: "a", op: "replace", find: "Elle chasse seule.", text: "Elle chasse en meute.", reason: "" },
      { section_id: "a", op: "replace", find: "Elle chasse en meute.", text: "Elle ne chasse plus.", reason: "" },
      { section_id: "zz", op: "append", find: "", text: "x", reason: "" },
      { section_id: "", op: "new_section", find: "", text: "Texte.", reason: "", new_title: "Chronologie" },
    ]);
    expect(out.updates.get("a")).toContain("Elle ne chasse plus.");
    expect(out.results.map((r) => r.ok)).toEqual([true, true, false, true]);
    expect(out.creates).toEqual([{ title: "Chronologie", content_md: "Texte." }]);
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

describe("routes /edits", () => {
  it("intègre une information à sa place, avec aperçu vérifié, puis l'applique", async () => {
    const cookie = await login("edits@example.com");
    const bibleId = ((await (
      await api(cookie, "/bibles", "POST", { markdown: `# W\n\n## Personnages\n\n${TEXT}\n\n## Géographie\n\nNew Salem.` })
    ).json()) as { id: string }).id;
    const sections = ((await (await api(cookie, `/bibles/${bibleId}/sections`)).json()) as { sections: Array<{ id: string; title: string; content_md: string }> }).sections;
    const perso = sections.find((s) => s.title === "Personnages")!;

    mockAnthropicText(
      JSON.stringify({
        summary: "Auk chasse désormais en meute.",
        findings: [
          {
            kind: "integration",
            title: "La chasse d'Auk",
            explanation: "",
            edits: [
              { section_id: perso.id, op: "replace", find: "Elle chasse seule.", text: "Elle chasse en meute depuis Salem.", reason: "Précise sa façon de chasser.", new_title: "" },
              { section_id: perso.id, op: "replace", find: "phrase inventée", text: "x", reason: "", new_title: "" },
            ],
          },
          { kind: "integration", title: "Rien de valable", explanation: "", edits: [{ section_id: "inconnue", op: "append", find: "", text: "x", reason: "", new_title: "" }] },
        ],
      }),
    );
    const res = await api(cookie, `/bibles/${bibleId}/edits/integrate`, "POST", { text: "Auk chasse en meute depuis Salem." });
    expect(res.status).toBe(200);
    const plan = (await res.json()) as {
      findings: Array<{ title: string; edits: Array<{ section_title: string; preview: { removed: string; added: string } }> }>;
      dropped: number;
    };
    expect(lastAnthropicPrompt()).toContain("Elle chasse seule.");
    expect(plan.findings).toHaveLength(1);
    expect(plan.dropped).toBe(1);
    expect(plan.findings[0].edits[0]).toMatchObject({
      section_title: "Personnages",
      preview: { removed: "Elle chasse seule.", added: "Elle chasse en meute depuis Salem." },
    });

    // Application : tout ou rien, sur le texte du moment.
    const edit = plan.findings[0].edits[0];
    const stale = await api(cookie, `/bibles/${bibleId}/edits/apply`, "POST", {
      edits: [edit, { section_id: perso.id, op: "replace", find: "n'existe pas", text: "y", reason: "" }],
    });
    expect(stale.status).toBe(409);
    const ok = await api(cookie, `/bibles/${bibleId}/edits/apply`, "POST", { edits: [edit] });
    expect(ok.status).toBe(200);
    const bible = (await (await api(cookie, `/bibles/${bibleId}`)).json()) as { canon_md: string };
    expect(bible.canon_md).toContain("Elle chasse en meute depuis Salem.");
    expect(bible.canon_md).not.toContain("Elle chasse seule.");
    // Réappliquer : le passage n'y est plus.
    expect((await api(cookie, `/bibles/${bibleId}/edits/apply`, "POST", { edits: [edit] })).status).toBe(409);
  });

  it("analyse une section : constats avec ou sans correction", async () => {
    const cookie = await login("edits-analyse@example.com");
    const bibleId = ((await (
      await api(cookie, "/bibles", "POST", { markdown: `# W\n\n## Personnages\n\n${TEXT}\n\nAuk est une vampire du trio.` })
    ).json()) as { id: string }).id;
    const sections = ((await (await api(cookie, `/bibles/${bibleId}/sections`)).json()) as { sections: Array<{ id: string; title: string }> }).sections;
    const perso = sections.find((s) => s.title === "Personnages")!;
    expect((await api(cookie, `/bibles/${bibleId}/edits/analyze`, "POST", { section_id: "nope" })).status).toBe(404);

    mockAnthropicText(
      JSON.stringify({
        summary: "Un doublon.",
        findings: [
          {
            kind: "doublon",
            title: "Auk décrite deux fois",
            explanation: "La dernière phrase redit le bloc d'Auk.",
            edits: [{ section_id: perso.id, op: "replace", find: "Auk est une vampire du trio.", text: "", reason: "Supprime la redite.", new_title: "" }],
          },
          { kind: "contradiction", title: "Iki et le Serpent Rouge", explanation: "À trancher.", edits: [] },
        ],
      }),
    );
    const res = await api(cookie, `/bibles/${bibleId}/edits/analyze`, "POST", { section_id: perso.id });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { findings: Array<{ kind: string; edits: unknown[] }> };
    expect(lastAnthropicPrompt()).toContain(`Section à\nrelire : « Personnages » [${perso.id}]`);
    expect(out.findings.map((f) => [f.kind, f.edits.length])).toEqual([
      ["doublon", 1],
      ["contradiction", 0],
    ]);
  });
});

describe("fiches suivant la bible", () => {
  it("le plan propose la mise à jour des fiches concernées, appliquée avec la bible", async () => {
    const cookie = await login("edits-fiches@example.com");
    const bibleId = ((await (
      await api(cookie, "/bibles", "POST", { markdown: `# W\n\n## Personnages\n\n${TEXT}` })
    ).json()) as { id: string }).id;
    const auk = ((await (
      await api(cookie, `/bibles/${bibleId}/codex`, "POST", {
        kind: "character",
        name: "Auk",
        summary: "Vampire du trio.",
        fields: { role: "Chasseuse solitaire", voice: "Sèche" },
      })
    ).json()) as { entry: { id: string } }).entry;
    const perso = ((await (await api(cookie, `/bibles/${bibleId}/sections`)).json()) as { sections: Array<{ id: string; title: string }> }).sections.find(
      (s) => s.title === "Personnages",
    )!;

    mockAnthropicText(
      JSON.stringify({
        summary: "Auk chasse en meute.",
        findings: [
          {
            kind: "integration",
            title: "La meute d'Auk",
            explanation: "",
            edits: [{ section_id: perso.id, op: "replace", find: "Elle chasse seule.", text: "Elle chasse avec la meute de Salem.", reason: "", new_title: "" }],
            entry_updates: [
              { entry_id: auk.id, kind: "", name: "", summary: "", fields: [{ key: "role", value: "Cheffe de la meute de Salem" }, { key: "voice", value: "Sèche" }, { key: "inconnu", value: "x" }], aliases_add: ["la Louve"], reason: "Son rôle change." },
              { entry_id: "", kind: "faction", name: "Meute de Salem", summary: "Vampires qui chassent ensemble.", fields: [{ key: "goal", value: "Tenir Salem" }], aliases_add: [], reason: "Nouvelle faction." },
              { entry_id: "", kind: "faction", name: "auk", summary: "Doublon", fields: [], aliases_add: [], reason: "" },
              { entry_id: "fantome", kind: "", name: "", summary: "x", fields: [], aliases_add: [], reason: "" },
            ],
          },
        ],
      }),
    );
    const res = await api(cookie, `/bibles/${bibleId}/edits/integrate`, "POST", { text: "Auk chasse désormais avec la meute de Salem." });
    expect(res.status).toBe(200);
    expect(lastAnthropicPrompt()).toContain(`[${auk.id}] (character) Auk`);
    const plan = (await res.json()) as {
      findings: Array<{ edits: unknown[]; entry_updates: Array<{ entry_name: string; is_new: boolean; changes: Array<{ key: string; old: string; new: string }>; aliases_add: string[] }> }>;
    };
    const ups = plan.findings[0].entry_updates;
    // Champ inchangé et champ inconnu écartés ; homonyme et fiche inconnue aussi.
    expect(ups.map((u) => [u.entry_name, u.is_new])).toEqual([
      ["Auk", false],
      ["Meute de Salem", true],
    ]);
    expect(ups[0].changes).toEqual([{ key: "role", label: "Rôle", old: "Chasseuse solitaire", new: "Cheffe de la meute de Salem" }]);
    expect(ups[0].aliases_add).toEqual(["la Louve"]);

    const ok = await api(cookie, `/bibles/${bibleId}/edits/apply`, "POST", { edits: plan.findings[0].edits, entry_edits: ups });
    expect(ok.status).toBe(200);
    const out = (await ok.json()) as { entries: Array<{ name: string; fields: Record<string, unknown>; aliases: string[]; status: string }> };
    expect(out.entries.map((e) => e.name).sort()).toEqual(["Auk", "Meute de Salem"]);
    const list = ((await (await api(cookie, `/bibles/${bibleId}/codex`)).json()) as { entries: Array<{ name: string; kind: string; summary: string; fields: Record<string, unknown>; aliases: string[]; status: string }> }).entries;
    expect(list.find((e) => e.name === "Auk")).toMatchObject({
      summary: "Vampire du trio.",
      fields: { role: "Cheffe de la meute de Salem", voice: "Sèche" },
      aliases: ["la Louve"],
    });
    expect(list.find((e) => e.name === "Meute de Salem")).toMatchObject({ kind: "faction", status: "canon", fields: { goal: "Tenir Salem" } });

    // Fiches seules (correction d'analyse « fiche ») : pas besoin de toucher la bible.
    const only = await api(cookie, `/bibles/${bibleId}/edits/apply`, "POST", {
      edits: [],
      entry_edits: [{ entry_id: auk.id, kind: "", name: "", summary: "Cheffe vampire de Salem.", fields: [], aliases_add: [], reason: "" }],
    });
    expect(only.status).toBe(200);
  });
});

describe("POST /edits/fix", () => {
  it("corrige un constat resté sans modification, avec la décision de l'auteur ; fiche désignée par son nom", async () => {
    const cookie = await login("edits-fix@example.com");
    const bibleId = ((await (
      await api(cookie, "/bibles", "POST", { markdown: `# W\n\n## Personnages\n\n${TEXT}` })
    ).json()) as { id: string }).id;
    await api(cookie, `/bibles/${bibleId}/codex`, "POST", { kind: "character", name: "Auk", summary: "Vampire.", fields: { role: "Chasseuse" } });
    const perso = ((await (await api(cookie, `/bibles/${bibleId}/sections`)).json()) as { sections: Array<{ id: string; title: string }> }).sections.find(
      (s) => s.title === "Personnages",
    )!;

    expect((await api(cookie, `/bibles/${bibleId}/edits/fix`, "POST", { title: "" })).status).toBe(400);

    mockAnthropicText(
      JSON.stringify({
        summary: "Fusionné.",
        findings: [
          {
            kind: "doublon",
            title: "Auk",
            explanation: "",
            edits: [{ section_id: perso.id, op: "replace", find: "Elle chasse seule.", text: "Elle chasse en meute.", reason: "Décision de l'auteur.", new_title: "" }],
            // Identifiant inventé, mais nom exact : rattachée à la fiche d'Auk.
            entry_updates: [{ entry_id: "auk-1", kind: "character", name: "Auk", summary: "", fields: [{ key: "role", value: "Cheffe de meute" }], aliases_add: [], reason: "" }],
          },
        ],
      }),
    );
    const res = await api(cookie, `/bibles/${bibleId}/edits/fix`, "POST", {
      section_id: perso.id,
      kind: "doublon",
      title: "Auk chasse seule et en meute",
      explanation: "Deux versions.",
      instruction: "Garder la meute.",
    });
    expect(res.status).toBe(200);
    const prompt = lastAnthropicPrompt();
    expect(prompt).toContain("CONSTAT (doublon) : Auk chasse seule et en meute");
    expect(prompt).toContain("Garder la meute.");
    const plan = (await res.json()) as { findings: Array<{ edits: unknown[]; entry_updates: Array<{ entry_name: string; is_new: boolean }> }> };
    expect(plan.findings[0].edits).toHaveLength(1);
    expect(plan.findings[0].entry_updates.map((u) => [u.entry_name, u.is_new])).toEqual([["Auk", false]]);
  });
});

describe("POST /writing/:wid/plan", () => {
  it("transmet la précision de l'auteur et garde un ajout dont le repère est introuvable", async () => {
    const cookie = await login("edits-writing@example.com");
    const bibleId = ((await (
      await api(cookie, "/bibles", "POST", { markdown: `# W\n\n## Personnages\n\n${TEXT}` })
    ).json()) as { id: string }).id;
    const wid = ((await (await api(cookie, `/bibles/${bibleId}/writing`, "POST", {})).json()) as { session: { id: string } }).session.id;
    await env.DB.prepare(`INSERT INTO writing_messages (id, writing_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)`)
      .bind(crypto.randomUUID(), wid, "Auk a une sœur jumelle.", Date.now())
      .run();
    const perso = ((await (await api(cookie, `/bibles/${bibleId}/sections`)).json()) as { sections: Array<{ id: string; title: string }> }).sections.find(
      (s) => s.title === "Personnages",
    )!;
    mockAnthropicText(
      JSON.stringify({
        summary: "Une sœur.",
        findings: [
          {
            kind: "integration",
            title: "La sœur d'Auk",
            explanation: "",
            edits: [{ section_id: perso.id, op: "insert_after", find: "un passage cité de travers", text: "Auk a une sœur jumelle.", reason: "", new_title: "" }],
            entry_updates: [],
          },
        ],
      }),
    );
    const res = await api(cookie, `/bibles/${bibleId}/writing/${wid}/plan`, "POST", { instruction: "Ajouter aussi son origine." });
    expect(res.status).toBe(200);
    expect(lastAnthropicPrompt()).toContain("Ajouter aussi son origine.");
    const plan = (await res.json()) as { dropped: number; findings: Array<{ edits: Array<{ op: string; preview: { added: string } }> }> };
    expect(plan.dropped).toBe(0);
    expect(plan.findings[0].edits[0].op).toBe("append");
    const ok = await api(cookie, `/bibles/${bibleId}/edits/apply`, "POST", { edits: plan.findings[0].edits });
    expect(ok.status).toBe(200);
  });
});

describe("normalizeLinks", () => {
  const t = linkTargets([
    { title: "Peuples & créatures", content_md: "### Vampires\n\nIls ne se cachent pas." },
    { title: "Géographie & lieux", content_md: "### La Pennsylvanie\n\nTexte." },
  ]);
  it("remet au format, rattache au titre exact et défait les liens sans cible", () => {
    expect(normalizeLinks("voir [Vampires](#bible:peuples & creatures/vampires)", t)).toBe(
      "voir [Vampires](#bible:Peuples%20%26%20cr%C3%A9atures/Vampires)",
    );
    expect(normalizeLinks("[déjà](#bible:Peuples%20%26%20cr%C3%A9atures)", t)).toBe("[déjà](#bible:Peuples%20%26%20cr%C3%A9atures)");
    expect(normalizeLinks("[loups](#bible:Peuples & créatures/Loups-garous)", t)).toBe("[loups](#bible:Peuples%20%26%20cr%C3%A9atures)");
    expect(normalizeLinks("[ailleurs](#bible:Section fantôme)", t)).toBe("ailleurs");
  });
});
