// Refonte R2 — protocole MJ v2 : le tour se clôt par un appel scene_update.
//
// Ce qui compte : l'état passe par la scène (et plus par des balises), les
// options arrivent en puces dans la narration pour l'ancien front, l'appel
// d'outil est renvoyé au modèle au tour suivant sous forme de tool_use suivi
// de son tool_result, et le filet de relance ne part plus quand la scène suffit.

import { env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicRequest,
  mockAnthropicScene,
  mockAnthropicStream,
  mockAnthropicText,
  unmockedAnthropicCalls,
} from "./anthropic-mock";
import { normalizeScene, renderChoices, repairJson, SCENE_TOOL, sceneEvents, sceneIsOpen } from "../src/sessions/scene";
import { assembleMessages, type HistoryTurn } from "../src/sessions/history";

const BASE = "http://loreforge.test";
const CACHE = { type: "ephemeral" as const };

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

function scene(overrides: Record<string, unknown> = {}) {
  return {
    location: "Le Gué gris",
    present: ["Maëlle Varn"],
    hotspots: [
      { label: "Parler à Maëlle", kind: "talk", target: "Maëlle Varn" },
      { label: "Traverser le gué", kind: "travel", target: "Aster" },
    ],
    choices: [{ character: "", options: ["J'interroge Maëlle", "Je traverse sans attendre"] }],
    roll: [],
    patch: {
      souffle: [],
      skills: [],
      facts: [],
      inventions: [],
      turn_mode: "unchanged",
      turn_order: [],
      scene_break: false,
    },
    ...overrides,
  };
}

describe("scene_update — lecture et traduction", () => {
  it("normalise une scène complète et tolère un objet partiel", () => {
    const s = normalizeScene(scene());
    expect(s.location).toBe("Le Gué gris");
    expect(s.hotspots[1]).toEqual({ label: "Traverser le gué", kind: "travel", target: "Aster" });
    expect(s.choices).toEqual([{ character: null, options: ["J'interroge Maëlle", "Je traverse sans attendre"] }]);
    expect(s.roll).toBeNull();
    expect(s.patch.turn_mode).toBeNull();

    const partial = normalizeScene({ choices: [{ options: ["", "  A  "] }], hotspots: [{ kind: "x" }] });
    expect(partial).toMatchObject({ location: null, present: [], hotspots: [], roll: null });
    expect(partial.choices).toEqual([{ character: null, options: ["A"] }]);
    expect(normalizeScene(null).choices).toEqual([]);
  });

  it("produit les mêmes événements que les anciennes balises, le jet en dernier", () => {
    const s = normalizeScene(
      scene({
        roll: [
          {
            character: "",
            reason: "forcer le passage",
            difficulty: "hard",
            stance: "disadvantage",
            bonuses: [{ source: "temperament", why: "têtu" }],
            skills: ["athlétisme"],
          },
        ],
        patch: {
          souffle: [{ character: "Mira", delta: -1 }, { character: "", delta: 0 }],
          skills: [{ character: "", name: "Crochetage", tier: "apprentissage", note: "" }],
          facts: ["Le gué est gardé."],
          inventions: [{ axis: "géographie", content: "Une stèle au milieu du gué." }],
          turn_mode: "sequential",
          turn_order: ["Mira", "Kaelen"],
          scene_break: true,
        },
      }),
    );
    expect(sceneEvents(s).map((e) => e.type)).toEqual([
      "souffle_delta",
      "skill_update",
      "fact",
      "invention",
      "turn_mode",
      "scene_break",
      "roll_request",
    ]);
    const roll = sceneEvents(s).at(-1);
    expect(roll).toMatchObject({
      type: "roll_request",
      request: { reason: "forcer le passage", difficulty: "hard", stance: "disadvantage", bonus_dice: 1 },
    });
    expect(roll).not.toHaveProperty("character");
    expect(sceneEvents(s)[0]).toEqual({ type: "souffle_delta", delta: -1, character: "Mira" });
  });

  it("rend les options au format que l'ancien front lit", () => {
    expect(renderChoices([{ character: null, options: ["J'avance", "Je recule"] }])).toBe("- J'avance\n- Je recule");
    expect(
      renderChoices([
        { character: "Mira", options: ["J'écoute"] },
        { character: "Kaelen", options: ["Je frappe"] },
      ]),
    ).toBe("Mira :\n- J'écoute\n\nKaelen :\n- Je frappe");
    expect(renderChoices([])).toBe("");
  });

  it("dit si la scène relance le joueur", () => {
    expect(sceneIsOpen(normalizeScene(scene()))).toBe(true);
    expect(sceneIsOpen(normalizeScene(scene({ choices: [] })))).toBe(false);
    expect(
      sceneIsOpen(
        normalizeScene(
          scene({
            choices: [],
            roll: [{ character: "", reason: "x", difficulty: "normal", stance: "neutral", bonuses: [], skills: [] }],
          }),
        ),
      ),
    ).toBe(true);
  });
});

describe("jet et options", () => {
  const roll = { character: "", reason: "Garder son calme", difficulty: "normal", stance: "", bonuses: [], skills: [] };

  it("retire les options du lanceur quand un jet suspend le tour", () => {
    expect(normalizeScene(scene({ roll: [roll] })).choices).toEqual([]);
  });

  it("à une table, garde celles des autres personnages", () => {
    const n = normalizeScene(
      scene({
        roll: [{ ...roll, character: "Naïa" }],
        choices: [
          { character: "Naïa", options: ["A", "B"] },
          { character: "Wei", options: ["C", "D"] },
        ],
      }),
    );
    expect(n.choices.map((g) => g.character)).toEqual(["Wei"]);
  });
});

describe("scene_update tronquée", () => {
  const full = JSON.stringify({
    choices: [{ character: "", options: ["J'interroge Maëlle", "Je traverse"] }],
    roll: [],
    patch: { souffle: [], skills: [], facts: ["Le gué est gardé."], inventions: [], turn_mode: "unchanged", turn_order: [], scene_break: false },
    location: "Le Gué gris",
    present: ["Maëlle Varn"],
    hotspots: [{ label: "Parler à Maëlle", kind: "talk", target: "Maëlle Varn" }],
  });

  it("place les options, le choix décisif et le jet en tête du schéma", () => {
    const required = (SCENE_TOOL.input_schema as { required: string[] }).required;
    expect(required.slice(0, 4)).toEqual(["choices", "pivot", "pivot_title", "roll"]);
    expect(Object.keys(SCENE_TOOL.input_schema.properties as object).slice(0, 4)).toEqual([
      "choices",
      "pivot",
      "pivot_title",
      "roll",
    ]);
  });

  it("garde un schéma assez léger pour la grammaire du mode strict", () => {
    // L'API refuse une grammaire compilée trop grosse : chaque énumération et
    // chaque niveau d'objets imbriqués la font grossir.
    const enums: string[][] = [];
    const depth = (node: unknown, d = 0): number => {
      if (!node || typeof node !== "object") return d;
      const n = node as Record<string, unknown>;
      if (Array.isArray(n.enum)) enums.push(n.enum as string[]);
      const here = n.type === "object" ? d + 1 : d;
      return Math.max(here, ...Object.values(n).map((v) => depth(v, here)));
    };
    expect(depth(SCENE_TOOL.input_schema)).toBeLessThanOrEqual(3);
    expect(enums.some((e) => e.includes("J1"))).toBe(false);
  });

  it("récupère les options quelle que soit la coupure après elles", () => {
    const after = full.indexOf('"roll"');
    for (let cut = after; cut < full.length; cut += 7) {
      const repaired = repairJson(full.slice(0, cut));
      expect(repaired, `coupure à ${cut}`).not.toBeNull();
      expect(normalizeScene(repaired).choices[0].options).toEqual(["J'interroge Maëlle", "Je traverse"]);
    }
  });

  it("ferme une chaîne coupée, y compris juste après un antislash", () => {
    expect(repairJson('{"location":"Le Gu')).toEqual({ location: "Le Gu" });
    expect(repairJson('{"location":"a\\')).toEqual({ location: "a" });
    expect(repairJson('{"a":1,"b"')).toEqual({ a: 1 });
    expect(repairJson("")).toBeNull();
  });
});

describe("historique — appariement tool_use / tool_result", () => {
  const turns: HistoryTurn[] = [
    { role: "user", text: "saisie 0" },
    {
      role: "assistant",
      text: "Narration 0.\n\n- J'avance\n- Je recule",
      model_text: "Narration 0.",
      scene: { id: "toolu_0", input: { location: "A" } },
    },
    { role: "user", text: "saisie 1" },
    { role: "assistant", text: "Narration 1 (ancien format).\n- J'avance\n- Je recule" },
  ];

  it("renvoie la narration seule + le tool_use, puis le tool_result en tête du tour suivant", () => {
    const messages = assembleMessages(turns, null, "nouveau tour", CACHE);
    expect(messages[1].content).toEqual([
      { type: "text", text: "Narration 0." },
      { type: "tool_use", id: "toolu_0", name: "scene_update", input: { location: "A" } },
    ]);
    expect(messages[2].content).toEqual([
      { type: "tool_result", tool_use_id: "toolu_0", content: "ok" },
      { type: "text", text: "saisie 1" },
    ]);
    // Tour d'avant le protocole : forme inchangée, et le tour suivant n'a pas
    // de tool_result à rendre.
    expect(messages[4]).toEqual({ role: "user", content: "nouveau tour" });
  });

  it("acquitte la scène du dernier tour dans le message courant", () => {
    const messages = assembleMessages(turns.slice(0, 2), null, "nouveau tour", CACHE);
    expect(messages.at(-1)!.content).toEqual([
      { type: "tool_result", tool_use_id: "toolu_0", content: "ok" },
      { type: "text", text: "nouveau tour" },
    ]);
    // Point de cache sur le dernier bloc du dernier tour stocké : le tool_use.
    expect((messages[1].content as Array<{ cache_control?: unknown }>)[1].cache_control).toEqual(CACHE);
  });

  it("n'acquitte jamais un tool_use sorti de la fenêtre", () => {
    const messages = assembleMessages(turns.slice(2), null, "nouveau tour", CACHE);
    expect(messages[0]).toEqual({ role: "user", content: "saisie 1" });
    expect(JSON.stringify(messages)).not.toContain("tool_result");
  });
});

// ── Parcours complet dans le Durable Object ────────────────────────────────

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

async function soloSession(email: string): Promise<{ cookie: string; id: string }> {
  const cookie = await login(email);
  const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Marches\n\nLe Gué gris." })).json()) as {
    id: string;
  };
  const { session_id } = (await (
    await post(cookie, "/api/sessions", { bible_id: bible.id, format: "oneshot" })
  ).json()) as { session_id: string };
  return { cookie, id: session_id };
}

interface PublicState {
  souffle: number;
  facts: string[];
  skills: Array<{ name: string; tier: string }>;
  pending_roll: { reason: string; difficulty: string } | null;
  log: Array<{ role: string; text: string }>;
}

describe("MJ v2 — un tour clos par scene_update", () => {
  it("applique l'état de la scène, envoie les options en puces et la scène au front", async () => {
    const { cookie, id } = await soloSession("scene-solo@example.com");
    const avant = unmockedAnthropicCalls();

    mockAnthropicScene(
      ["La brume se lève sur le gué. ", "Maëlle Varn vous attend."],
      scene({
        patch: {
          souffle: [{ character: "", delta: -1 }],
          skills: [{ character: "", name: "Pistage", tier: "découverte", note: "" }],
          facts: ["Maëlle garde le gué."],
          inventions: [],
          turn_mode: "unchanged",
          turn_order: [],
          scene_break: false,
        },
      }),
      { id: "toolu_setup" },
    );
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();

    expect(sse).toContain("event: scene\n");
    expect(sse).toContain('"location":"Le Gué gris"');
    expect(sse).toContain("- J'interroge Maëlle");
    // Pas de relance : la scène proposait déjà la suite.
    expect(unmockedAnthropicCalls()).toBe(avant);
    expect((lastAnthropicRequest()!.tools as Array<{ name: string }>).map((t) => t.name)).toEqual([
      "scene_update",
    ]);

    const state = (await (await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } })).json()) as PublicState;
    expect(state.souffle).toBe(2);
    expect(state.facts).toContain("Maëlle garde le gué.");
    expect(state.skills.map((s) => s.name)).toContain("Pistage");
    const last = state.log.at(-1)!;
    expect(last.text).toContain("Maëlle Varn vous attend.");
    expect(last.text).toContain("- Je traverse sans attendre");

    // Tour suivant : le modèle relit son appel d'outil, acquitté.
    mockAnthropicScene(
      ["Vous posez le pied dans l'eau glacée…"],
      scene({
        choices: [],
        roll: [
          {
            character: "",
            reason: "traverser le courant",
            difficulty: "hard",
            stance: "neutral",
            bonuses: [],
            skills: [],
          },
        ],
      }),
      { id: "toolu_t1" },
    );
    const sse2 = await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "je traverse" })).text();
    expect(sse2).not.toContain("- J'interroge");

    const messages = lastAnthropicRequest()!.messages!;
    const assistant = messages.at(-2)!.content as Array<{ type: string; id?: string; text?: string }>;
    expect(assistant.map((b) => b.type)).toEqual(["text", "tool_use"]);
    expect(assistant[0].text).not.toContain("- J'interroge"); // narration seule
    expect(assistant[1].id).toBe("toolu_setup");
    const tail = messages.at(-1)!.content as Array<{ type: string; tool_use_id?: string; text?: string }>;
    expect(tail[0]).toEqual({ type: "tool_result", tool_use_id: "toolu_setup", content: "ok" });
    expect(tail.at(-1)!.text).toContain("je traverse");

    const state2 = (await (await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } })).json()) as PublicState;
    expect(state2.pending_roll).toMatchObject({ reason: "traverser le courant", difficulty: "hard" });
    expect(unmockedAnthropicCalls()).toBe(avant);
  });

  it("garde les options d'une scène coupée par le plafond, sans relance", async () => {
    const { cookie, id } = await soloSession("scene-coupee@example.com");
    const avant = unmockedAnthropicCalls();
    // Dans l'ordre où le modèle l'écrit (celui du schéma) : options d'abord.
    const { choices, roll, patch, location, present, hotspots } = scene();
    const json = JSON.stringify({ choices, roll, patch, location, present, hotspots });
    // Le flux s'arrête au milieu des hotspots : les options sont déjà passées.
    const cut = json.slice(0, json.indexOf('"hotspots"') + 30);
    mockAnthropicScene(["La brume se lève."], JSON.parse(JSON.stringify({})), { id: "toolu_cut", raw: cut });
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    expect(sse).toContain("- J'interroge Maëlle");
    expect(sse).toContain("event: scene\n");
    expect(unmockedAnthropicCalls()).toBe(avant);
  });

  it("ne relance pas une scène sans options, et règle l'effort du MJ", async () => {
    const { cookie, id } = await soloSession("scene-fermee@example.com");
    const avant = unmockedAnthropicCalls();
    mockAnthropicScene(["Le gué se referme derrière toi."], scene({ choices: [] }));
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    expect(sse).toContain("event: scene\n");
    expect(unmockedAnthropicCalls()).toBe(avant);
    expect(lastAnthropicRequest()!.output_config).toEqual({ effort: "low" });
  });

  it("ne garde plus l'état de session dans le KV", async () => {
    const { cookie, id } = await soloSession("scene-kv@example.com");
    mockAnthropicScene(["La brume se lève."], scene());
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    const res = await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("playing");
    expect(await env.CACHE.get(`session:${id}:state`)).toBeNull();
  });

  it("retombe sur la relance quand le modèle oublie l'outil", async () => {
    const { cookie, id } = await soloSession("scene-oubli@example.com");
    mockAnthropicStream(["La brume se lève. Rien d'autre."]);
    mockAnthropicText("- J'avance\n- J'attends");
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    expect(sse).toContain("- J'avance");
    expect(sse).not.toContain("event: scene\n");
    // La relance déclare l'outil (l'historique pourrait en contenir) mais
    // interdit de l'appeler : elle doit rendre du texte.
    expect(lastAnthropicRequest()!.tool_choice).toEqual({ type: "none" });
  });
});
