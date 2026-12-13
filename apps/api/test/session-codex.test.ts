// Refonte R2.2 — le codex dans le contexte du MJ : l'index des noms dans le
// prompt système, la scène reliée aux fiches, et les fiches du lieu et des
// PNJ présents dans le contexte du tour suivant.

import { SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicPrompt,
  lastAnthropicRequest,
  mockAnthropicScene,
} from "./anthropic-mock";
import {
  buildCodexIndex,
  buildSceneSheets,
  nameKey,
  resolveSceneRefs,
  type CodexEntry,
} from "../src/sessions/codex-context";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

const entries: CodexEntry[] = [
  {
    id: "loc-1",
    kind: "location",
    name: "Le Gué gris",
    aliases: ["Gué des Cendres"],
    summary: "Passage à gué surveillé, au pied des Marches.",
    body: "Les pierres plates sont glissantes à la crue.",
    fields: { ambiance: "Brume et odeur de vase." },
  },
  {
    id: "pnj-1",
    kind: "character",
    name: "Maëlle Varn",
    aliases: ["la passeuse"],
    summary: "Passeuse du gué, méfiante envers les étrangers.",
    body: "",
    fields: {},
  },
];

describe("codex — fonctions pures", () => {
  it("compare les noms sans casse, accents ni article", () => {
    expect(nameKey("Le Gué  GRIS")).toBe(nameKey("gue gris"));
    expect(nameKey("L'Aster")).toBe(nameKey("aster"));
  });

  it("relie lieu et PNJ par nom ou alias, et laisse les inventions sans fiche", () => {
    const refs = resolveSceneRefs(
      { location: "gué des cendres", present: ["La passeuse", "Un colporteur"] },
      entries,
    );
    expect(refs.location).toEqual({ name: "gué des cendres", id: "loc-1", kind: "location" });
    expect(refs.present.map((p) => p.id)).toEqual(["pnj-1", null]);
  });

  it("relie un nom précisé ou abrégé, mais jamais un doute", () => {
    const more: CodexEntry[] = [
      ...entries,
      { id: "pnj-2", kind: "character", name: "Haro Kenji", aliases: [], summary: "", body: "", fields: {} },
      { id: "pnj-3", kind: "character", name: "Haro Sen", aliases: [], summary: "", body: "", fields: {} },
      { id: "pnj-4", kind: "character", name: "Wei Lan", aliases: [], summary: "", body: "", fields: {} },
    ];
    const refs = resolveSceneRefs(
      { location: "Le Gué gris, rive nord", present: ["Wei", "Haro", "Maëlle"] },
      more,
    );
    expect(refs.location?.id).toBe("loc-1");
    // Wei : un seul Wei. Haro : deux Haro, on ne choisit pas. Maëlle : prénom de Maëlle Varn.
    expect(refs.present.map((p) => p.id)).toEqual(["pnj-4", null, "pnj-1"]);
    // Deux lettres : trop court pour une recherche partielle.
    expect(resolveSceneRefs({ location: "Lo", present: [] }, [{ ...entries[0], name: "Lo Gris", aliases: [] }]).location?.id).toBeNull();
  });

  it("indexe les noms par type, avec alias et résumé", () => {
    const index = buildCodexIndex(entries);
    expect(index).toContain("Lieux :\n- Le Gué gris (aussi : Gué des Cendres) — Passage à gué");
    expect(index).toContain("- Maëlle Varn (aussi : la passeuse)");
    expect(buildCodexIndex([])).toBe("");
  });

  it("rend les fiches des seules entités reliées", () => {
    const sheets = buildSceneSheets({ location: { name: "x", id: "loc-1", kind: "location" }, present: [] }, entries);
    expect(sheets).toContain("### Le Gué gris (lieu)");
    expect(sheets).toContain("Ambiance : Brume et odeur de vase.");
    expect(sheets).not.toContain("Maëlle");
    expect(buildSceneSheets(null, entries)).toBe("");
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

const patch = {
  souffle: [],
  skills: [],
  facts: [],
  inventions: [],
  turn_mode: "unchanged",
  turn_order: [],
  scene_break: false,
};

describe("codex — dans la partie", () => {
  it("indexe le codex, relie la scène et passe les fiches au tour suivant", async () => {
    const cookie = await login("codex-mj@example.com");
    const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Marches\n\nLe Gué gris." })).json()) as {
      id: string;
    };
    for (const e of entries) {
      const res = await post(cookie, `/api/bibles/${bible.id}/codex`, {
        kind: e.kind,
        name: e.name,
        aliases: e.aliases,
        summary: e.summary,
        body_md: e.body,
        fields: e.fields,
      });
      expect(res.status).toBe(201);
    }
    const { session_id: id } = (await (
      await post(cookie, "/api/sessions", { bible_id: bible.id, format: "oneshot" })
    ).json()) as { session_id: string };

    mockAnthropicScene(["La brume couvre le gué."], {
      choices: [{ character: "", options: ["J'appelle la passeuse", "J'attends"] }],
      roll: [],
      patch,
      location: "Gué des Cendres",
      present: ["la passeuse", "Un colporteur"],
      hotspots: [],
    });
    const sse = await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    const system = JSON.stringify(lastAnthropicRequest()!.system);
    expect(system).toContain("== CODEX (noms officiels) ==");
    expect(system).toContain("Maëlle Varn (aussi : la passeuse)");

    const sceneData = JSON.parse(sse.split("event: scene\ndata: ")[1].split("\n")[0]) as {
      refs: { location: { kind: string }; present: Array<{ id: string | null }> };
    };
    expect(sceneData.refs.location.kind).toBe("location");
    expect(sceneData.refs.present[0].id).toBeTruthy();
    expect(sceneData.refs.present[1].id).toBeNull();

    const state = (await (
      await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } })
    ).json()) as {
      scene_refs: { present: unknown[] };
      scene: { choices: Array<{ options: string[] }>; refs: unknown };
      log: Array<{ role: string; text: string; narration?: string }>;
    };
    expect(state.scene_refs.present).toHaveLength(2);
    // La reprise retrouve la scène, et le récit sans les options en puces.
    expect(state.scene.choices[0].options).toEqual(["J'appelle la passeuse", "J'attends"]);
    expect(state.scene.refs).toBeTruthy();
    // La consigne de mise en place n'est pas une action du joueur.
    expect(state.log.find((e) => e.role === "player")?.text).toBe("");
    const gm = state.log.find((e) => e.role === "gm")!;
    expect(gm.text).toContain("- J'appelle la passeuse");
    expect(gm.narration).toBe("La brume couvre le gué.");

    mockAnthropicScene(["Maëlle sort de la brume."], {
      choices: [{ character: "", options: ["Je la salue", "Je recule"] }],
      roll: [],
      patch,
      location: "Le Gué gris",
      present: ["Maëlle Varn"],
      hotspots: [],
    });
    await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "j'appelle" })).text();
    const prompt = lastAnthropicPrompt();
    expect(prompt).toContain("Fiches du codex pour la scène en cours");
    expect(prompt).toContain("### Le Gué gris (lieu)");
    expect(prompt).toContain("### Maëlle Varn (personnage)");
  });
});
