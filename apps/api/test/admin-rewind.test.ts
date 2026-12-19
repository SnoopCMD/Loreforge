// Retour en arrière d'administration : jamais offert au joueur, derrière un
// jeton secret. Les tours retirés emportent ce qu'ils avaient changé.

import { SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { assertAnthropicMockConsumed, installAnthropicMock, lastAnthropicRequest, mockAnthropicScene } from "./anthropic-mock";

const BASE = "http://loreforge.test";
const TOKEN = "test-admin-token-0123456789abcdef0123";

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

const post = (cookie: string, path: string, body: unknown) =>
  SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });

const admin = (path: string, init: RequestInit = {}, token = TOKEN) =>
  SELF.fetch(`${BASE}/api/admin${path}`, {
    ...init,
    headers: { "content-type": "application/json", "x-admin-token": token },
  });

function scene(o: { facts?: string[]; skills?: unknown[]; souffle?: unknown[]; options?: string[] } = {}) {
  return {
    choices: [{ character: "", options: o.options ?? ["J'avance", "J'attends"] }],
    pivot: [],
    pivot_title: "",
    roll: [],
    patch: {
      souffle: o.souffle ?? [],
      skills: o.skills ?? [],
      facts: o.facts ?? [],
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
  };
}

interface State {
  facts: string[];
  souffle: number;
  skills: Array<{ name: string }>;
  scene: { choices: Array<{ options: string[] }> } | null;
  log: Array<{ role: string; text: string }>;
}

describe("retour en arrière (administration)", () => {
  it("n'existe pas sans le jeton", async () => {
    expect((await admin("/sessions/x/turns", {}, "mauvais")).status).toBe(404);
    expect((await SELF.fetch(`${BASE}/api/admin/sessions/x/turns`)).status).toBe(404);
  });

  it("ramène la partie à un tour, défait ses effets, et la laisse reprendre", async () => {
    const cookie = await login("rewind@example.com");
    const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Zuma\n\nUne école." })).json()) as { id: string };
    const { session_id: id } = (await (await post(cookie, "/api/sessions", { bible_id: bible.id, format: "campaign" })).json()) as {
      session_id: string;
    };

    mockAnthropicScene(["Le cours commence."], scene({ facts: ["Le cours de spécialisation commence."], options: ["Je m'assois", "Je pars"] }));
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    mockAnthropicScene(
      ["Ton pouvoir s'éveille."],
      scene({
        facts: ["Screenboy a éveillé un nouveau pouvoir."],
        skills: [{ character: "", name: "Éveil", tier: "découverte", note: "" }],
        souffle: [{ character: "", delta: -1 }],
      }),
    );
    await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "Je m'assois" })).text();

    const listed = (await (await admin(`/sessions/${id}/turns`)).json()) as {
      stored: number;
      turns: Array<{ index: number; role: string; text: string; choices?: string[] }>;
    };
    expect(listed.stored).toBe(4);
    expect(listed.turns[1].choices).toEqual(["Je m'assois", "Je pars"]);
    expect(listed.turns[3].text).toContain("Ton pouvoir s'éveille.");

    expect((await admin(`/sessions/${id}/rewind`, { method: "POST", body: JSON.stringify({ keep: 3 }) })).status).toBe(409);
    const res = await admin(`/sessions/${id}/rewind`, { method: "POST", body: JSON.stringify({ keep: 2 }) });
    expect(await res.json()).toMatchObject({ ok: true, stored: 2, turn: 1, removed: 2 });

    const state = (await (await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } })).json()) as State;
    expect(state.facts).toContain("Le cours de spécialisation commence.");
    expect(state.facts).not.toContain("Screenboy a éveillé un nouveau pouvoir.");
    expect(state.skills).toEqual([]);
    expect(state.souffle).toBe(3);
    expect(state.scene?.choices[0].options).toEqual(["Je m'assois", "Je pars"]);
    expect(state.log.some((e) => e.text.includes("Ton pouvoir s'éveille."))).toBe(false);

    // La partie reprend du point de retour, sans les tours retirés.
    mockAnthropicScene(["On te demande ta voie : chasseur, soignant ou chercheur."], scene());
    await (await post(cookie, `/api/sessions/${id}/turn`, { player_input: "Je demande quelles spécialités existent" })).text();
    const history = JSON.stringify(lastAnthropicRequest()!.messages);
    expect(history).toContain("Le cours commence.");
    expect(history).not.toContain("Ton pouvoir s'éveille.");
  });
});
