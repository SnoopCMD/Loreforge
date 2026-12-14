// Modifications ciblées de la bible (R5) : intégrer au bon endroit au lieu
// d'ajouter en fin de section, relire pour trouver doublons et contradictions,
// toujours avec un aperçu vérifié et une application tout-ou-rien.

import { SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyEdit, applyEdits, locate } from "../src/bibles/edits";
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
