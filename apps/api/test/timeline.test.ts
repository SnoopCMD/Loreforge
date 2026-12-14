// Frise chronologique (R5) : lecture de la section « Chronologie ».

import { describe, expect, it } from "vitest";
import { formatEvent, parseTimeline, splitDate } from "../src/bibles/timeline";

describe("splitDate", () => {
  it("sépare un repère de date d'un titre", () => {
    expect(splitDate("1692 — Procès de Salem")).toEqual({ date: "1692", title: "Procès de Salem" });
    expect(splitDate("An 300 : la Chute")).toEqual({ date: "An 300", title: "la Chute" });
    expect(splitDate("Ère de la Création (−10 000 – 0)")).toEqual({ date: "−10 000 – 0", title: "Ère de la Création" });
    expect(splitDate("1580 – 1630 — Âge des bûchers")).toEqual({ date: "1580 – 1630", title: "Âge des bûchers" });
    expect(splitDate("1600 · Âge des bûchers")).toEqual({ date: "1600", title: "Âge des bûchers" });
    expect(splitDate("XVIIe siècle")).toEqual({ date: "XVIIe siècle", title: "" });
    expect(splitDate("La Grande Guerre Divine")).toEqual({ date: null, title: "La Grande Guerre Divine" });
    expect(splitDate("L'ère d'exploration")).toEqual({ date: null, title: "L'ère d'exploration" });
  });
});

describe("parseTimeline", () => {
  it("lit une liste numérotée d'ères sous un titre qui redit la section", () => {
    const md = `### 2. Chronologie du monde

1. **L'ère d'exploration** — Début de l'expansion spatiale.
2. **La découverte de la Source** — Une nouvelle énergie apparaît.
3. **L'après (présent narratif)** — Reconstruction fragile.

❓ Combien de temps sépare le cataclysme du présent ?`;
    const tl = parseTimeline(md);
    expect(tl.eras).toHaveLength(0);
    expect(tl.events.map((e) => [e.title, e.date, e.marker, e.now])).toEqual([
      ["L'ère d'exploration", null, "1.", false],
      ["La découverte de la Source", null, "2.", false],
      ["L'après (présent narratif)", null, "3.", true],
    ]);
    expect(tl.events[1].body).toBe("Une nouvelle énergie apparaît.");
    expect(md.slice(tl.events[1].start, tl.events[1].end)).toBe("2. **La découverte de la Source** — Une nouvelle énergie apparaît.");
    expect(tl.questions).toEqual(["Combien de temps sépare le cataclysme du présent ?"]);
    expect(tl.structured).toBe(true);
  });

  it("lit des ères en intertitres, avec leur texte et leurs événements datés", () => {
    const md = `Cinq grandes ères.

### Ère de la Création

Zuma créa le premier Monde.

| Nom | Concept |
| --- | --- |
| Vital | Vie |

### La Libération (1692 – 1750)

- **1692 — Salem** — Les sorcières renversent le procès.
  Elles prennent la ville.
- **1750 · Premier Gardien public**

### Époque

Modernité contemporaine, de nos jours.`;
    const tl = parseTimeline(md);
    expect(tl.intro).toBe("Cinq grandes ères.");
    expect(tl.eras.map((e) => [e.title, e.date, e.events.length, e.now])).toEqual([
      ["Ère de la Création", null, 0, false],
      ["La Libération", "1692 – 1750", 2, false],
      ["Époque", null, 0, true],
    ]);
    expect(tl.eras[0].intro).toContain("| Vital | Vie |");
    const salem = tl.eras[1].events[0];
    expect([salem.date, salem.title, salem.body]).toEqual(["1692", "Salem", "Les sorcières renversent le procès. Elles prennent la ville."]);
    expect(md.slice(salem.start, salem.end)).toBe("- **1692 — Salem** — Les sorcières renversent le procès.\n  Elles prennent la ville.");
    expect(tl.eras[1].events[1]).toMatchObject({ date: "1750", title: "Premier Gardien public", body: "" });
    expect(md.slice(tl.eras[1].start, tl.eras[1].end).startsWith("### La Libération")).toBe(true);
    expect(md.slice(tl.eras[1].start, tl.eras[1].end).endsWith("**1750 · Premier Gardien public**")).toBe(true);
  });

  it("une prose sans repère n'est pas structurée", () => {
    const tl = parseTimeline("Le monde est vieux. Personne ne sait d'où il vient.");
    expect(tl.structured).toBe(false);
    expect(tl.intro).toBe("Le monde est vieux. Personne ne sait d'où il vient.");
  });
});

describe("formatEvent", () => {
  it("écrit la forme canonique", () => {
    expect(formatEvent("-", { date: "1692", title: "Salem", body: "Le procès\ntourne mal." })).toBe("- **1692 — Salem** — Le procès tourne mal.");
    expect(formatEvent("3.", { date: null, title: "Le Cataclysme", body: "" })).toBe("3. **Le Cataclysme**");
  });
});

import { SELF } from "cloudflare:test";
import { afterEach, beforeAll } from "vitest";
import { assertAnthropicMockConsumed, installAnthropicMock, lastAnthropicPrompt, mockAnthropicText } from "./anthropic-mock";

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
const api = (cookie: string, path: string, method = "GET", body?: unknown) =>
  SELF.fetch(`${BASE}/api${path}`, {
    method,
    headers: body === undefined ? { cookie } : { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("routes /timeline", () => {
  it("lit la frise dans la section Chronologie, et prépare une mise au format", async () => {
    const cookie = await login("frise@example.com");
    const bibleId = ((await (
      await api(cookie, "/bibles", "POST", { markdown: "# W\n\n## Chronologie\n\n- **1692 — Salem** — Le procès tourne.\n\n## Personnages\n\nAuk." })
    ).json()) as { id: string }).id;
    const res = (await (await api(cookie, `/bibles/${bibleId}/timeline`)).json()) as {
      section: { id: string; title: string };
      timeline: { events: Array<{ date: string; title: string }> };
    };
    expect(res.section.title).toBe("Chronologie");
    expect(res.timeline.events).toMatchObject([{ date: "1692", title: "Salem" }]);

    expect((await api(cookie, `/bibles/${bibleId}/timeline/plan`, "POST", { mode: "x" })).status).toBe(400);
    mockAnthropicText(JSON.stringify({ summary: "Déjà au format.", findings: [] }));
    const plan = await api(cookie, `/bibles/${bibleId}/timeline/plan`, "POST", { mode: "gather" });
    expect(plan.status).toBe(200);
    expect(lastAnthropicPrompt()).toContain(`section chronologique « Chronologie » [${res.section.id}]`);
  });

  it("une Chronologie vide (section de base) donne une frise vide", async () => {
    const cookie = await login("frise-vide@example.com");
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: "# W\n\n## Personnages\n\nAuk." })).json()) as { id: string }).id;
    const res = (await (await api(cookie, `/bibles/${bibleId}/timeline`)).json()) as {
      section: { title: string };
      timeline: { structured: boolean };
    };
    expect(res.section.title).toBe("Chronologie");
    expect(res.timeline.structured).toBe(false);
  });
});
