// Continuité : choix décisifs (rares, jamais forcés), ajouts de l'auteur en
// cours de partie (événements, fil rouge revu) et suites de partie.

import { env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicRequest,
  mockAnthropicError,
  mockAnthropicScene,
  mockAnthropicSceneWithPause,
  mockAnthropicStream,
  mockAnthropicText,
  unmockedAnthropicCalls,
} from "./anthropic-mock";
import { demotePivot, normalizeScene, renderChoices, resetStrictRejection, sceneIsOpen } from "../src/sessions/scene";
import {
  buildDirectionContext,
  buildPreviously,
  markDelivered,
  previouslyBlock,
  PIVOT_COOLDOWN_TURNS,
} from "../src/sessions/continuity";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

const STARTERS = {
  title: "Ton premier compagnon",
  options: [
    { name: "Braise", pitch: "Un renardeau de feu, vif et colérique.", action: "Je choisis Braise, le renardeau de feu." },
    { name: "Ondine", pitch: "Une loutre d'eau, patiente.", action: "Je choisis Ondine, la loutre d'eau." },
    { name: "Ronce", pitch: "Un hérisson des haies, têtu.", action: "Je choisis Ronce, le hérisson." },
  ],
};

/** Le choix décisif tel que le schéma le demande : voies à plat, enjeu à part. */
const PIVOT = { pivot: STARTERS.options, pivot_title: STARTERS.title };

function scene(overrides: Record<string, unknown> = {}) {
  return {
    choices: [{ character: "", options: ["J'avance", "J'attends"] }],
    pivot: [],
    pivot_title: "",
    roll: [],
    patch: {
      souffle: [],
      skills: [],
      facts: [],
      quests: [],
      items: [],
      inventions: [],
      turn_mode: "unchanged",
      turn_order: [],
      scene_break: false,
    },
    location: "Le Labo",
    present: [],
    hotspots: [],
    ...overrides,
  };
}

describe("choix décisif — lecture", () => {
  it("remplace les options, cède devant un jet, exige deux voies", () => {
    const s = normalizeScene(scene(PIVOT));
    expect(s.pivot?.options.map((o) => o.name)).toEqual(["Braise", "Ondine", "Ronce"]);
    expect(s.choices).toEqual([]);
    expect(sceneIsOpen(s)).toBe(true);

    const withRoll = normalizeScene(
      scene({
        ...PIVOT,
        roll: [{ character: "", reason: "x", difficulty: "hard", stance: "neutral", bonuses: [], skills: [] }],
      }),
    );
    expect(withRoll.pivot).toBeNull();

    const lonely = normalizeScene(scene({ pivot: [{ title: "Seul", options: [STARTERS.options[0]] }] }));
    expect(lonely.pivot).toBeNull();
    expect(lonely.choices[0].options).toEqual(["J'avance", "J'attends"]);
    expect(normalizeScene(scene()).pivot).toBeNull();
    // Les scènes de la première version, imbriquées, se lisent encore.
    expect(normalizeScene(scene({ pivot: [STARTERS] })).pivot?.title).toBe("Ton premier compagnon");
  });

  it("se rabat en options ordinaires", () => {
    const d = demotePivot(normalizeScene(scene(PIVOT)));
    expect(d.pivot).toBeNull();
    expect(renderChoices(d.choices)).toContain("- Je choisis Ondine, la loutre d'eau.");
  });
});

describe("continuité — logique pure", () => {
  it("dit au MJ ce qui a changé, et rien sinon", () => {
    expect(buildDirectionContext({ direction: { events: [] }, initialTrame: "A", turn: 3, lastPivotTurn: null })).toBe("");
    expect(
      buildDirectionContext({ direction: { trame: "A", events: [] }, initialTrame: "A", turn: 3, lastPivotTurn: null }),
    ).toBe("");

    const ctx = buildDirectionContext({
      direction: {
        trame: "Retrouver la sœur",
        events: [
          { id: "1", text: "Un orage éclate", created_at: 1, delivered_turn: null },
          { id: "2", text: "Le pont s'effondre", created_at: 1, delivered_turn: 2 },
          { id: "3", text: "Vieux", created_at: 1, delivered_turn: 1 - 10 },
        ],
      },
      initialTrame: "Autre",
      turn: 3,
      lastPivotTurn: 2,
    });
    expect(ctx).toContain("Fil rouge REVU par l'auteur en cours de partie — il remplace celui donné au début : Retrouver la sœur");
    expect(ctx).toContain("DÈS CE TOUR :\n- Un orage éclate");
    expect(ctx).toContain("à continuer de faire vivre :\n- Le pont s'effondre");
    expect(ctx).not.toContain("Vieux");
    expect(ctx).toContain("Un choix décisif a été proposé il y a 1 tour : pivot reste vide.");
    expect(
      buildDirectionContext({ direction: { trame: null, events: [] }, initialTrame: "A", turn: 1, lastPivotTurn: null }),
    ).toContain("retiré le fil rouge");
  });

  it("marque reçus seulement les événements envoyés avant la narration", () => {
    const d = markDelivered(
      {
        events: [
          { id: "a", text: "x", created_at: 10, delivered_turn: null },
          { id: "b", text: "y", created_at: 30, delivered_turn: null },
        ],
      },
      20,
      4,
    );
    expect(d.events.map((e) => e.delivered_turn)).toEqual([4, null]);
  });

  it("récapitule la partie précédente, l'histoire avant la dernière scène", () => {
    const md = buildPreviously({
      bibleTitle: "Zuma",
      characterName: "Screenboy",
      trame: null,
      summaryMd: null,
      acts: [{ act_index: 0, title: "Le premier cours", context_summary_md: "Il arrive à l'école." }],
      facts: ["Braise est son compagnon."],
      journal: {
        places: [],
        people: [],
        quests: [{ name: "L'examen", id: null, status: "active", objective: "Réussir", steps: [], first_turn: 1, updated_turn: 1 }],
        items: [{ name: "Badge", id: null, note: "en cuivre", first_turn: 1 }],
      },
      lastNarration: "La cloche sonne.",
    });
    expect(md.indexOf("Le premier cours")).toBeLessThan(md.indexOf("La cloche sonne."));
    expect(md).toContain("- Braise est son compagnon.");
    expect(md).toContain("- L'examen : Réussir");
    expect(md).toContain("- Badge — en cuivre");
    expect(previouslyBlock(md, 3)).toContain("épisode\n3 de la saga");
    expect(previouslyBlock(null)).toBe("");
  });
});

// ── Parcours dans le Durable Object ────────────────────────────────────────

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

const post = (cookie: string, path: string, body?: unknown) =>
  SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const getJson = async <T,>(cookie: string, path: string) =>
  (await (await SELF.fetch(`${BASE}${path}`, { headers: { cookie } })).json()) as T;

async function soloSession(email: string, trame?: string) {
  const cookie = await login(email);
  const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Zuma\n\nUne école de dresseurs." })).json()) as {
    id: string;
  };
  const { session_id } = (await (
    await post(cookie, "/api/sessions", { bible_id: bible.id, format: "campaign", ...(trame ? { trame } : {}) })
  ).json()) as { session_id: string };
  return { cookie, id: session_id, bibleId: bible.id };
}

const systemText = () =>
  (lastAnthropicRequest()!.system as Array<{ text: string }>).map((b) => b.text).join("");
const lastUserText = () => {
  const content = lastAnthropicRequest()!.messages!.at(-1)!.content;
  return typeof content === "string"
    ? content
    : (content as Array<{ type: string; text?: string }>).map((b) => b.text ?? "").join("");
};

interface State {
  trame: string | null;
  scene: { pivot?: { title: string } | null; choices: Array<{ options: string[] }> } | null;
  direction: { trame: string | null; events: Array<{ id: string; text: string; pending: boolean }> };
  journal: { items: Array<{ name: string }>; quests: Array<{ name: string; status: string }> };
  sequel_of: string | null;
  episode: number;
}

describe("choix décisif — dans la partie", () => {
  it("montre les cartes, puis refuse un second choix trop rapproché", async () => {
    const { cookie, id } = await soloSession("pivot@example.com");
    mockAnthropicScene(["Le professeur pose trois œufs sur la table."], scene({ choices: [], ...PIVOT }));
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    expect(sse).toContain('"pivot":{"title":"Ton premier compagnon"');
    // L'ancien front lit les voies en puces.
    expect(sse).toContain("- Je choisis Braise, le renardeau de feu.");
    let state = await getJson<State>(cookie, `/api/sessions/${id}/state`);
    expect(state.scene?.pivot?.title).toBe("Ton premier compagnon");

    mockAnthropicScene(["Braise jappe."], scene({ choices: [], ...PIVOT }));
    const sse2 = await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "Je choisis Braise" })).text();
    expect(lastUserText()).toContain("Un choix décisif a été proposé il y a 1 tour : pivot reste vide.");
    expect(sse2).toContain('"pivot":null');
    state = await getJson<State>(cookie, `/api/sessions/${id}/state`);
    expect(state.scene?.pivot ?? null).toBeNull();
    expect(state.scene?.choices[0].options).toContain("Je choisis Ondine, la loutre d'eau.");
    expect(PIVOT_COOLDOWN_TURNS).toBeGreaterThan(1);
  });
});

describe("ajouts de l'auteur en cours de partie", () => {
  it("fait advenir un événement au tour suivant, sans toucher au prompt système", async () => {
    const { cookie, id } = await soloSession("direction@example.com", "Gagner le tournoi");
    expect((await post(cookie, `/api/sessions/${id}/direction`, { event: "Trop tôt" })).status).toBe(409);

    mockAnthropicScene(["Premier jour."], scene());
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    const system1 = systemText();

    const res = await post(cookie, `/api/sessions/${id}/direction`, { event: "Un rival vole le badge du héros" });
    expect(res.status).toBe(200);
    expect((await post(cookie, `/api/sessions/${id}/direction`, { event: "  " })).status).toBe(400);
    const trameRes = await post(cookie, `/api/sessions/${id}/direction`, { trame: "Retrouver le badge volé" });
    expect(((await trameRes.json()) as { direction: State["direction"] }).direction.trame).toBe("Retrouver le badge volé");

    let state = await getJson<State>(cookie, `/api/sessions/${id}/state`);
    expect(state.trame).toBe("Retrouver le badge volé");
    expect(state.direction.events).toMatchObject([{ text: "Un rival vole le badge du héros", pending: true }]);

    mockAnthropicScene(["Un garçon file avec ton badge."], scene());
    await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "Je vais en cours" })).text();
    expect(systemText()).toBe(system1);
    expect(lastUserText()).toContain("DÈS CE TOUR :\n- Un rival vole le badge du héros");
    expect(lastUserText()).toContain("Fil rouge REVU par l'auteur en cours de partie — il remplace celui donné au début : Retrouver le badge volé");

    state = await getJson<State>(cookie, `/api/sessions/${id}/state`);
    expect(state.direction.events[0].pending).toBe(false);

    mockAnthropicScene(["Tu le poursuis."], scene());
    await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "Je le poursuis" })).text();
    expect(lastUserText()).not.toContain("DÈS CE TOUR");
    expect(lastUserText()).toContain("à continuer de faire vivre :\n- Un rival vole le badge du héros");
  });

  it("laisse retirer un événement en attente, et réserve le geste à l'hôte", async () => {
    const { cookie, id } = await soloSession("direction-cancel@example.com");
    mockAnthropicScene(["Premier jour."], scene());
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    const { direction } = (await (await post(cookie, `/api/sessions/${id}/direction`, { event: "Une éclipse" })).json()) as {
      direction: State["direction"];
    };
    const cancel = await post(cookie, `/api/sessions/${id}/direction`, { cancel_event: direction.events[0].id });
    expect(((await cancel.json()) as { direction: State["direction"] }).direction.events).toEqual([]);

    const other = await login("direction-intrus@example.com");
    expect((await post(other, `/api/sessions/${id}/direction`, { event: "x" })).status).toBe(404);
  });
});

describe("suites de partie", () => {
  it("hérite de l'histoire, des quêtes ouvertes et du sac de la partie d'origine", async () => {
    const { cookie, id, bibleId } = await soloSession("suite@example.com", "Devenir dresseur");
    mockAnthropicScene(
      ["Le professeur te tend un badge."],
      scene({
        patch: {
          souffle: [],
          skills: [],
          facts: ["Le héros a choisi Braise."],
          quests: [{ name: "L'examen d'entrée", status: "active", objective: "Réussir l'épreuve", step: "" }],
          items: [{ name: "Badge de cuivre", change: "gain", note: "gravé à son nom" }],
          inventions: [],
          turn_mode: "unchanged",
          turn_order: [],
          scene_break: false,
        },
      }),
    );
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();

    const other = await login("suite-intrus@example.com");
    expect((await post(other, "/api/sessions", { sequel_of: id })).status).toBe(404);

    const created = await post(cookie, "/api/sessions", { sequel_of: id });
    expect(created.status).toBe(201);
    const { session_id: suite } = (await created.json()) as { session_id: string };

    let state = await getJson<State>(cookie, `/api/sessions/${suite}/state`);
    expect(state.sequel_of).toBe(id);
    expect(state.episode).toBe(2);
    expect(state.trame).toBe("Devenir dresseur");
    expect(state.journal.items.map((i) => i.name)).toEqual(["Badge de cuivre"]);
    expect(state.journal.quests).toMatchObject([{ name: "L'examen d'entrée", status: "active" }]);

    mockAnthropicScene(["Un an plus tard."], scene());
    await (await post(cookie, `/api/sessions/${suite}/setup`, { answers: [] })).text();
    expect(systemText()).toContain("== LA PARTIE PRÉCÉDENTE ==");
    expect(systemText()).toContain("- Le héros a choisi Braise.");
    expect(systemText()).toContain("Le professeur te tend un badge.");
    expect(lastUserText()).toContain("C'est une SUITE");

    const { sessions } = await getJson<{ sessions: Array<{ id: string; sequel_of: string | null }> }>(
      cookie,
      `/api/sessions?bible_id=${bibleId}`,
    );
    expect(sessions.find((s) => s.id === suite)?.sequel_of).toBe(id);

    // La partie d'origine se supprime ; sa suite reste, sans le lien.
    const del = await SELF.fetch(`${BASE}/api/sessions/${id}`, { method: "DELETE", headers: { cookie } });
    expect(del.status).toBe(200);
    const after = await getJson<{ sessions: Array<{ id: string; sequel_of: string | null }> }>(cookie, "/api/sessions");
    expect(after.sessions.find((s) => s.id === suite)?.sequel_of).toBeNull();
  });
});

describe("saga — le livre continue d'un épisode à l'autre", () => {
  it("rédige le précédemment d'après le livre, numérote à la suite et prolonge les pistes", async () => {
    const { cookie, id } = await soloSession("saga@example.com");
    mockAnthropicScene(["L'œuf craque sous tes doigts."], scene());
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO session_chapters (session_id, chapter_index, title, turn_start, turn_end, text_md, written_at, created_at, updated_at)
         VALUES (?, 0, 'L''éclosion', 0, 1, 'Braise naquit dans la cendre.', ?, ?, ?)`,
      ).bind(id, now, now, now),
      env.DB.prepare(
        `INSERT INTO session_chapters (session_id, chapter_index, title, turn_start, turn_end, text_md, written_at, created_at, updated_at)
         VALUES (?, 1, 'Le premier cours', 1, 2, 'Le professeur Sorel ferma la porte du labo derrière eux.', ?, ?, ?)`,
      ).bind(id, now, now, now),
    ]);
    // Joué après le dernier chapitre : le précédemment doit le couvrir aussi.
    mockAnthropicScene(["Braise mord le rival."], scene());
    await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "Je défie le rival" })).text();

    mockAnthropicText("### L'histoire jusqu'ici\nLe héros a fait éclore Braise et défié son rival.");
    const created = await post(cookie, "/api/sessions", { sequel_of: id });
    expect(created.status).toBe(201);
    const recapAsk = JSON.stringify(lastAnthropicRequest()!.messages);
    expect(recapAsk).toContain("## Chapitre 1 — L'éclosion");
    expect(recapAsk).toContain("Le professeur Sorel ferma la porte");
    expect(recapAsk).toContain("Je défie le rival");
    const { session_id: suite } = (await created.json()) as { session_id: string };

    // Une seconde suite sans que le livre ait bougé : pas de nouvel appel.
    const calls = unmockedAnthropicCalls();
    expect((await post(cookie, "/api/sessions", { sequel_of: id })).status).toBe(201);
    expect(unmockedAnthropicCalls()).toBe(calls);

    // Pistes de fil rouge : elles prolongent l'épisode précédent.
    mockAnthropicText(JSON.stringify({ trames: ["Battre le rival au tournoi.", "Suivre Sorel à la capitale."] }));
    const ideas = await post(cookie, `/api/sessions/${suite}/trame/suggest`);
    expect(ideas.status).toBe(200);
    const trameAsk = JSON.stringify(lastAnthropicRequest()!.messages);
    expect(trameAsk).toContain("PRÉCÉDEMMENT");
    expect(trameAsk).toContain("défié son rival");
    expect(trameAsk).toContain("épisode 2 de la saga");

    mockAnthropicScene(["Un an a passé."], scene());
    await (await post(cookie, `/api/sessions/${suite}/setup`, { answers: [] })).text();
    expect(systemText()).toContain("Le héros a fait éclore Braise et défié son rival.");

    type BookRes = {
      chapters: Array<{ title: string; text_md: string | null }>;
      saga: { episode: number; chapter_offset: number; previous: { id: string } | null; next: { id: string } | null };
    };
    const book = await getJson<BookRes>(cookie, `/api/sessions/${suite}/book`);
    expect(book.saga).toMatchObject({ episode: 2, chapter_offset: 2, previous: { id }, next: null });
    const parentBook = await getJson<BookRes>(cookie, `/api/sessions/${id}/book`);
    expect(parentBook.saga.next?.id).toBe(suite);

    const cut = await post(cookie, `/api/sessions/${suite}/book/cut`, {});
    expect(((await cut.json()) as BookRes).chapters[0].title).toBe("Chapitre 3");
    mockAnthropicStream(["Un an plus tard, Braise avait grandi."]);
    await (await post(cookie, `/api/sessions/${suite}/book/chapters/0/write`)).text();
    const writeAsk = JSON.stringify(lastAnthropicRequest()!.messages);
    expect(writeAsk).toContain("chapitre 3, « Chapitre 3 »");
    expect(writeAsk).toContain("Le professeur Sorel ferma la porte du labo derrière eux.");
  });
});

describe("le flux reste vivant pendant toute la narration", () => {
  // Le signe de vie s'arrêtait au premier mot du MJ. Or entre la narration et
  // scene_update, le modèle peut se taire longtemps (réflexion, puis la scène
  // elle-même, jamais relayée) : au-delà de 20 s, le client coupait le tour —
  // « Le narrateur s'est interrompu » sur la scène 1 d'une suite.
  it("bat aussi dans les silences qui suivent les premiers mots", async () => {
    const { cookie, id } = await soloSession("battement-long@example.com");
    mockAnthropicSceneWithPause(["Un an a passé. "], scene(), 6000);
    const flux = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    const premierMot = flux.indexOf("event: narration");
    expect(premierMot).toBeGreaterThan(-1);
    expect(flux.indexOf(": attente du narrateur", premierMot)).toBeGreaterThan(premierMot);
    expect(flux).toContain("event: done");
  }, 20_000);
});

describe("grammaire du mode strict refusée", () => {
  afterEach(() => resetStrictRejection());

  it("rejoue la narration sans strict, puis s'en passe pour la suite", async () => {
    const { cookie, id } = await soloSession("grammaire@example.com");
    mockAnthropicError(400, "The compiled grammar is too large, which would cause performance issues. Simplify your tool schemas.");
    mockAnthropicScene(["Le dortoir s'éveille."], scene());
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    expect(sse).toContain("event: done");
    expect(sse).not.toContain("generation_failed");
    const tool = (lastAnthropicRequest()!.tools as Array<{ strict?: boolean }>)[0];
    expect(tool.strict).toBe(false);

    mockAnthropicScene(["Bowlie roule sa boule."], scene());
    await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "Je salue Bowlie" })).text();
    expect((lastAnthropicRequest()!.tools as Array<{ strict?: boolean }>)[0].strict).toBe(false);
  });

  it("laisse passer les autres erreurs 400", async () => {
    const { cookie, id } = await soloSession("grammaire-autre@example.com");
    mockAnthropicError(400, "messages: invalid");
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    expect(sse).toContain("generation_failed");
  });
});
