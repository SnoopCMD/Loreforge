// La fiche codex du personnage joueur arrive au MJ à chaque tour, et les images
// des fiches sont décrites pour lui (il ne voit pas les images).

import { env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicPrompt,
  lastAnthropicRequest,
  mockAnthropicScene,
  mockAnthropicText,
} from "./anthropic-mock";
import { buildPlayerSheets, buildSceneSheets, toCodexEntry, type CodexEntry } from "../src/sessions/codex-context";
import { describeMissingImages } from "../src/codex/describe";
import type { EntryRow } from "../src/codex/db";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

const screenboy: CodexEntry = {
  id: "pj-1",
  kind: "character",
  name: "Screenboy",
  aliases: [],
  summary: "Apprenti gardien à tête de télé.",
  body: "",
  fields: { role: "Maîtrise : vol téléguidé de la balle acquis, rappel à venir." },
  imageDescription: "Un garçon à tête de téléviseur cathodique, batte sur l'épaule.",
};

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

const scene = {
  choices: [{ character: "", options: ["J'avance", "J'attends"] }],
  pivot: [],
  pivot_title: "",
  roll: [],
  patch: { souffle: [], skills: [], facts: [], quests: [], items: [], inventions: [], turn_mode: "unchanged", turn_order: [], scene_break: false },
  location: "Dortoir",
  present: ["Screenboy"],
  hotspots: [],
};

describe("fiche codex du personnage joueur", () => {
  it("la retrouve par son nom, sans la répéter parmi les fiches de scène", () => {
    const players = buildPlayerSheets(["screenboy", ""], [screenboy]);
    expect(players.ids).toEqual(["pj-1"]);
    expect(players.text).toContain("### Screenboy (personnage)");
    expect(players.text).toContain("vol téléguidé de la balle acquis");
    expect(players.text).toContain("D'après son image : Un garçon à tête de téléviseur");
    const refs = { location: null, present: [{ name: "Screenboy", id: "pj-1", kind: "character" as const }] };
    expect(buildSceneSheets(refs, [screenboy], players.ids)).toBe("");
    expect(buildPlayerSheets(["Inconnu"], [screenboy]).text).toBe("");
  });

  it("la passe au MJ dès la scène 1, à côté de la fiche de personnage", async () => {
    const cookie = await login("pj-codex@example.com");
    const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Zuma\n\nUne école." })).json()) as { id: string };
    const created = await post(cookie, `/api/bibles/${bible.id}/codex`, {
      kind: "character",
      name: "Screenboy",
      summary: "Apprenti gardien à tête de télé.",
      fields: { role: "Maîtrise : vol téléguidé de la balle acquis." },
    });
    expect(created.status).toBe(201);
    const user = await env.DB.prepare(`SELECT user_id FROM bibles WHERE id = ?`).bind(bible.id).first<{ user_id: string }>();
    await env.DB.prepare(
      `INSERT INTO characters (id, bible_id, user_id, name, sheet_json, created_at) VALUES ('sb', ?, ?, 'Screenboy', ?, ?)`,
    )
      .bind(bible.id, user!.user_id, JSON.stringify({ ability: "contrôle sa balle" }), Date.now())
      .run();
    const { session_id: id } = (await (
      await post(cookie, "/api/sessions", { bible_id: bible.id, character_id: "sb", format: "oneshot" })
    ).json()) as { session_id: string };

    mockAnthropicScene(["Le dortoir s'éveille."], scene);
    await (await post(cookie, `/api/sessions/${id}/setup`, { answers: [] })).text();
    const first = lastAnthropicPrompt();
    expect(first).toContain("Fiche du codex du personnage joueur");
    expect(first).toContain("vol téléguidé de la balle acquis");
    // Elle prime sur ce qui la contredit, et personne ne la cite en jeu.
    expect(first).toContain("c'est dépassé");
    expect(JSON.stringify(lastAnthropicRequest()!.system)).toContain("IMMERSION");
    // La fiche de personnage reste dans le prompt système, comme avant.
    expect(JSON.stringify(lastAnthropicRequest()!.system)).toContain("contrôle sa balle");
  });
});

describe("description des images du codex", () => {
  it("décrit les images sans description, et oublie celle d'une image remplacée", async () => {
    const cookie = await login("images@example.com");
    const bible = (await (await post(cookie, "/api/bibles", { markdown: "# Zuma\n\nUne école." })).json()) as { id: string };
    const { entry } = (await (
      await post(cookie, `/api/bibles/${bible.id}/codex`, { kind: "character", name: "Sofa", summary: "Un canapé vivant." })
    ).json()) as { entry: { id: string } };
    await env.BUCKET.put("codex/test/sofa.png", new Uint8Array([137, 80, 78, 71, 1, 2, 3]));
    await env.DB.prepare(`UPDATE codex_entries SET image_r2_key = ?, image_content_type = 'image/png' WHERE id = ?`)
      .bind("codex/test/sofa.png", entry.id)
      .run();

    mockAnthropicText("Un canapé de velours vert, accoudoirs en forme de bras croisés.");
    expect(await describeMissingImages(env, bible.id)).toBe(1);
    const request = lastAnthropicRequest()!;
    const content = request.messages![0].content as Array<{ type: string; text?: string }>;
    expect(content[0].type).toBe("image");
    expect(content[1].text).toContain("« Sofa »");

    const row = (await env.DB.prepare(`SELECT * FROM codex_entries WHERE id = ?`).bind(entry.id).first<EntryRow>())!;
    expect(toCodexEntry(row).imageDescription).toBe("Un canapé de velours vert, accoudoirs en forme de bras croisés.");
    // Déjà décrite : rien à refaire.
    expect(await describeMissingImages(env, bible.id)).toBe(0);

    // Nouvelle image : l'ancienne description ne vaut plus pour elle.
    await env.DB.prepare(`UPDATE codex_entries SET image_r2_key = 'codex/test/autre.png' WHERE id = ?`).bind(entry.id).run();
    const replaced = (await env.DB.prepare(`SELECT * FROM codex_entries WHERE id = ?`).bind(entry.id).first<EntryRow>())!;
    expect(toCodexEntry(replaced).imageDescription).toBe("");
  });
});
