// Journal de partie (R4) : lieux et rencontres déduits de la scène, quêtes et
// objets tenus par patch.quests / patch.items, refournis au MJ chaque tour.

import { SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicPrompt,
  mockAnthropicScene,
  mockStartingItems,
} from "./anthropic-mock";
import type { CodexEntry } from "../src/sessions/codex-context";
import {
  applyJournalPatch,
  buildJournalContext,
  emptyJournal,
  readJournal,
  recordScene,
  seedItems,
} from "../src/sessions/journal";
import { normalizeScene } from "../src/sessions/scene";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

const codex: CodexEntry[] = [
  { id: "q-1", kind: "quest", name: "La fiole vendue", aliases: [], summary: "", body: "", fields: {} },
  { id: "i-1", kind: "item", name: "Clé de cuivre", aliases: ["la clé"], summary: "", body: "", fields: {} },
];

describe("journal — fonctions pures", () => {
  it("retient lieux et rencontres, compte les retours, ignore les figurants", () => {
    const at = (loc: string, present: string[]) => ({
      location: { name: loc, id: null, kind: null },
      present: present.map((name) => ({ name, id: null, kind: null })),
    });
    let j = recordScene(emptyJournal(), at("Le Gué gris", ["Maëlle Varn", "Un colporteur"]), 1);
    j = recordScene(j, at("Le Gué gris", ["Maëlle Varn"]), 2);
    j = recordScene(j, at("Aster", []), 3);
    j = recordScene(j, at("le gué gris", []), 4);
    expect(j.places.map((p) => `${p.name}:${p.visits}:${p.last_turn}`)).toEqual(["Le Gué gris:2:4", "Aster:1:3"]);
    expect(j.people.map((p) => p.name)).toEqual(["Maëlle Varn"]);
  });

  it("suit une quête du codex par étapes et tient l'inventaire", () => {
    let j = applyJournalPatch(
      emptyJournal(),
      {
        quests: [{ name: "la fiole vendue", status: "active", objective: "Trouver le vendeur", step: "" }],
        items: [{ name: "Clé de cuivre", change: "gain", note: "tiède" }, { name: "Corde", change: "gain", note: "" }],
      },
      codex,
      2,
    );
    j = applyJournalPatch(
      j,
      {
        quests: [{ name: "La fiole vendue", status: "active", objective: "Suivre le passeur", step: "Vendeur trouvé" }],
        items: [{ name: "la clé", change: "lose", note: "" }],
      },
      codex,
      5,
    );
    expect(j.quests).toHaveLength(1);
    expect(j.quests[0]).toMatchObject({
      name: "La fiole vendue",
      id: "q-1",
      objective: "Suivre le passeur",
      steps: ["Vendeur trouvé"],
      first_turn: 2,
      updated_turn: 5,
    });
    expect(j.items.map((i) => i.name)).toEqual(["Corde"]);

    j = applyJournalPatch(j, { quests: [{ name: "La fiole vendue", status: "done", objective: "x", step: "" }], items: [] }, codex, 7);
    expect(j.quests[0]).toMatchObject({ status: "done", objective: "" });
    expect(buildJournalContext(j)).not.toContain("Quêtes en cours");
    expect(buildJournalContext(j)).toContain("- Corde");
    expect(readJournal(undefined)).toEqual(emptyJournal());
  });

  it("range les objets de la fiche une fois, sans doublon", () => {
    const j = seedItems(
      { ...emptyJournal(), items: [{ name: "Clé de cuivre", id: "i-1", note: "", first_turn: 2 }] },
      { items: [{ name: "Radio portative", note: "piles faibles" }, { name: "la clé", note: "" }, { name: " " }] },
      codex,
    );
    expect(j.seeded).toBe(true);
    expect(j.items.map((i) => `${i.name}:${i.source ?? "jeu"}`)).toEqual(["Clé de cuivre:jeu", "Radio portative:sheet"]);
    expect(readJournal(j).seeded).toBe(true);
  });

  it("lit quêtes et objets dans scene_update, sans planter sur un patch ancien", () => {
    const scene = normalizeScene({
      patch: {
        quests: [{ name: "Q", status: "active", objective: "o", step: "" }, { name: "X", status: "bof" }],
        items: [{ name: "Clé", change: "gain", note: "" }],
      },
    });
    expect(scene.patch.quests.map((q) => q.name)).toEqual(["Q"]);
    expect(scene.patch.items).toHaveLength(1);
    expect(normalizeScene({ patch: {} }).patch.quests).toEqual([]);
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

function post(cookie: string, path: string, body: unknown): Promise<Response> {
  return SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

const basePatch = {
  souffle: [],
  skills: [],
  facts: [],
  quests: [],
  items: [],
  inventions: [],
  turn_mode: "unchanged",
  turn_order: [],
  scene_break: false,
};

describe("journal — dans la partie", () => {
  it("tient le journal et le refournit au MJ", async () => {
    const cookie = await login("journal-mj@example.com");
    const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Marches\n\nLe Gué gris." })).json()) as {
      id: string;
    };
    const { session_id: id } = (await (
      await post(cookie, "/api/sessions", { bible_id: bible.id, format: "oneshot" })
    ).json()) as { session_id: string };

    mockAnthropicScene(["La brume couvre le gué."], {
      choices: [{ character: "", options: ["J'avance", "J'attends"] }],
      roll: [],
      patch: {
        ...basePatch,
        quests: [{ name: "Passer le gué", status: "active", objective: "Payer la passeuse", step: "" }],
        items: [{ name: "Bourse de cuivre", change: "gain", note: "trois pièces" }],
      },
      location: "Le Gué gris",
      present: ["Maëlle Varn", "Un colporteur"],
      hotspots: [],
    });
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    expect(sse).toContain("event: journal");

    const state = (await (await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } })).json()) as {
      journal: { places: Array<{ name: string }>; people: Array<{ name: string }>; quests: Array<{ objective: string }>; items: unknown[] };
    };
    expect(state.journal.places.map((p) => p.name)).toEqual(["Le Gué gris"]);
    expect(state.journal.people.map((p) => p.name)).toEqual(["Maëlle Varn"]);
    expect(state.journal.quests[0].objective).toBe("Payer la passeuse");
    expect(state.journal.items).toHaveLength(1);

    mockAnthropicScene(["Elle tend la main."], {
      choices: [{ character: "", options: ["Je paie", "Je refuse"] }],
      roll: [],
      patch: basePatch,
      location: "Le Gué gris",
      present: ["Maëlle Varn"],
      hotspots: [],
    });
    const turn = await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "j'avance" })).text();
    expect(turn).toContain("event: journal");
    const prompt = lastAnthropicPrompt();
    expect(prompt).toContain("Quêtes en cours (nom exact — objectif courant) :\n- Passer le gué — Payer la passeuse");
    expect(prompt).toContain("- Bourse de cuivre (trois pièces)");
  });

  it("tire l'inventaire de départ de la fiche, avant le contexte du premier tour", async () => {
    const cookie = await login("journal-sac@example.com");
    const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Marches\n\nLe Gué gris." })).json()) as {
      id: string;
    };
    const { id: characterId } = (await (
      await post(cookie, "/api/characters", {
        bible_id: bible.id,
        name: "Naïa",
        sheet_json: { equipement: "une radio, sa caisse à outils" },
      })
    ).json()) as { id: string };
    const { session_id: id } = (await (
      await post(cookie, "/api/sessions", { bible_id: bible.id, character_id: characterId, format: "oneshot" })
    ).json()) as { session_id: string };

    mockStartingItems([
      { name: "Radio", note: "" },
      { name: "Caisse à outils", note: "" },
    ]);
    mockAnthropicScene(["La brume couvre le gué."], {
      choices: [{ character: "", options: ["J'avance", "J'attends"] }],
      roll: [],
      patch: basePatch,
      location: "Le Gué gris",
      present: [],
      hotspots: [],
    });
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    expect(lastAnthropicPrompt()).toContain("Inventaire du personnage :\n- Radio\n- Caisse à outils");

    const state = (await (await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } })).json()) as {
      journal: { items: Array<{ name: string; source?: string }> };
    };
    expect(state.journal.items.map((i) => i.name)).toEqual(["Radio", "Caisse à outils"]);
  });
});
