// Conversations avec les PNJ (R3) : un tour adressé à des personnages entre
// dans l'histoire unique, étiqueté, et le MJ le joue en dialogue.

import { SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicPrompt,
  mockAnthropicScene,
} from "./anthropic-mock";
import { parseTalk, talkDisplayText, talkInstruction, talkMessage } from "../src/sessions/talk";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

describe("conversation — fonctions pures", () => {
  it("valide les interlocuteurs et la phase", () => {
    expect(parseTalk(undefined)).toBeNull();
    expect(parseTalk({ with: [" Maëlle ", "maëlle", "Wei"], phase: "say" })).toEqual({
      with: ["Maëlle", "Wei"],
      phase: "say",
    });
    expect(parseTalk({ with: [], phase: "say" })).toBe("invalid");
    expect(parseTalk({ with: ["A"], phase: "shout" })).toBe("invalid");
    expect(parseTalk({ with: ["A", "B", "C", "D", "E"], phase: "open" })).toBe("invalid");
  });

  it("étiquette la saisie et n'en montre que la réplique", () => {
    const say = { with: ["Maëlle", "Wei"], phase: "say" as const };
    const stored = talkMessage(say, "  Combien pour passer ? ");
    expect(stored).toBe("[Conversation : Maëlle et Wei] Combien pour passer ?");
    expect(talkDisplayText(say, stored)).toBe("Combien pour passer ?");
    const open = { with: ["Maëlle"], phase: "open" as const };
    expect(talkMessage(open, "")).toBe("[Conversation : Maëlle] J'aborde Maëlle.");
    expect(talkDisplayText(open, talkMessage(open, ""))).toBe("");
    expect(talkMessage({ with: ["Maëlle"], phase: "close" }, "")).toBe("[Fin de conversation : Maëlle]");
  });

  it("demande des répliques en conversation, des actions en la quittant", () => {
    expect(talkInstruction({ with: ["Maëlle"], phase: "open" })).toContain("RÉPLIQUES");
    expect(talkInstruction({ with: ["Maëlle"], phase: "close" })).toContain("ACTIONS");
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

type LogEntry = { role: string; text: string; talk?: { with: string[]; phase: string } };

describe("conversation — dans la partie", () => {
  it("aborde, parle et quitte un PNJ dans l'histoire unique", async () => {
    const cookie = await login("talk-mj@example.com");
    const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Marches\n\nLe Gué gris." })).json()) as {
      id: string;
    };
    const { session_id: id } = (await (
      await post(cookie, "/api/sessions", { bible_id: bible.id, format: "oneshot" })
    ).json()) as { session_id: string };
    const scene = (choices: string[], hotspots: unknown[] = []) => ({
      choices: [{ character: "", options: choices }],
      roll: [],
      patch,
      location: "Le Gué gris",
      present: ["Maëlle Varn"],
      hotspots,
    });

    mockAnthropicScene(["La brume couvre le gué."], scene(["J'avance", "J'attends"]));
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();

    expect((await post(cookie, `/api/sessions/${id}/turn`, { player_input: "x", talk: { with: [], phase: "say" } })).status).toBe(400);

    // Aborder : pas de texte, le MJ joue l'approche et propose des répliques.
    mockAnthropicScene(
      ["Maëlle lève les yeux."],
      scene(["« Combien ? »", "« Belle brume. »"], [{ label: "Partir", kind: "travel", target: "Aster" }]),
    );
    const sse = await (
      await post(cookie, `/api/sessions/${id}/turn`, { player_input: "", talk: { with: ["Maëlle Varn"], phase: "open" } })
    ).text();
    expect(lastAnthropicPrompt()).toContain("== CONVERSATION EN COURS ==");
    const sent = JSON.parse(sse.split("event: scene\ndata: ")[1].split("\n")[0]) as { hotspots: unknown[] };
    expect(sent.hotspots).toEqual([]);

    mockAnthropicScene(["« Trois pièces. »"], scene(["« D'accord. »", "« Trop cher. »"]));
    await (
      await post(cookie, `/api/sessions/${id}/turn`, {
        player_input: "Combien ?",
        talk: { with: ["Maëlle Varn"], phase: "say" },
      })
    ).text();
    expect(lastAnthropicPrompt()).toContain("[Conversation : Maëlle Varn] Combien ?");

    let state = (await (await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } })).json()) as {
      scene: { talk: string[] | null };
      log: LogEntry[];
    };
    expect(state.scene.talk).toEqual(["Maëlle Varn"]);
    const talked = state.log.filter((e) => e.talk);
    expect(talked.map((e) => `${e.role}:${e.talk!.phase}:${e.text.split("\n")[0]}`)).toEqual([
      "player:open:",
      "gm:open:Maëlle lève les yeux.",
      "player:say:Combien ?",
      "gm:say:« Trois pièces. »",
    ]);

    // Quitter : le MJ clôt l'échange et rend des actions.
    mockAnthropicScene(["Tu la salues et t'éloignes."], scene(["Je traverse", "Je fais demi-tour"]));
    await (
      await post(cookie, `/api/sessions/${id}/turn`, { player_input: "", talk: { with: ["Maëlle Varn"], phase: "close" } })
    ).text();
    expect(lastAnthropicPrompt()).toContain("== FIN DE CONVERSATION ==");
    state = (await (await SELF.fetch(`${BASE}/api/sessions/${id}/state`, { headers: { cookie } })).json()) as {
      scene: { talk: string[] | null };
      log: LogEntry[];
    };
    expect(state.scene.talk).toBeNull();
    // Une consigne de conversation ne reste jamais dans l'historique.
    expect(lastAnthropicPrompt().split("== CONVERSATION EN COURS ==").length).toBe(1);
  });
});
