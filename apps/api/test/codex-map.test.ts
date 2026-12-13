// Carte de l'univers (R5) : une image par bible, des épingles sur les lieux.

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
import { normalizeLayout } from "../src/codex/maplayout";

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

function api(cookie: string, path: string, method = "GET", body?: unknown): Promise<Response> {
  return SELF.fetch(`${BASE}/api/bibles${path}`, {
    method,
    headers: body === undefined ? { cookie } : { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function upload(cookie: string, bibleId: string, type = "image/png"): Promise<Response> {
  const form = new FormData();
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
  form.append("file", new File([bytes], "carte.png", { type }));
  return SELF.fetch(`${BASE}/api/bibles/${bibleId}/codex/map`, {
    method: "PUT",
    headers: { cookie },
    body: form,
  });
}

interface MapView {
  image_url: string;
}
interface Entry {
  id: string;
  map_pos: { x: number; y: number } | null;
}

describe("carte de l'univers", () => {
  it("enregistre la carte, place les épingles, et garde les positions sans image", async () => {
    const cookie = await login("carte@example.com");
    const bibleId = ((await (await api(cookie, "", "POST", { markdown: "# Marches\n\nTexte." })).json()) as {
      id: string;
    }).id;

    const empty = (await (await api(cookie, `/${bibleId}/codex`)).json()) as { map: MapView | null };
    expect(empty.map).toBeNull();

    const put = await upload(cookie, bibleId);
    expect(put.status).toBe(200);
    const { map } = (await put.json()) as { map: MapView };
    expect(map.image_url).toMatch(new RegExp(`/api/bibles/${bibleId}/codex/map\\?v=\\d+$`));
    const served = await SELF.fetch(`${BASE}${map.image_url}`, { headers: { cookie } });
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    await served.arrayBuffer();

    expect((await upload(cookie, bibleId, "text/plain")).status).toBe(400);

    // Une seconde image remplace la première, l'ancienne part de R2.
    const first = await env.DB.prepare(`SELECT r2_key FROM codex_maps WHERE bible_id = ?`)
      .bind(bibleId)
      .first<{ r2_key: string }>();
    expect((await upload(cookie, bibleId)).status).toBe(200);
    const second = await env.DB.prepare(`SELECT r2_key FROM codex_maps WHERE bible_id = ?`)
      .bind(bibleId)
      .first<{ r2_key: string }>();
    expect(second?.r2_key).not.toBe(first?.r2_key);

    const { entry } = (await (
      await api(cookie, `/${bibleId}/codex`, "POST", { kind: "location", name: "Le Gué gris" })
    ).json()) as { entry: Entry };
    expect(entry.map_pos).toBeNull();

    const placed = await api(cookie, `/${bibleId}/codex/${entry.id}`, "PATCH", { map_pos: { x: 0.25, y: 0.123456 } });
    expect(((await placed.json()) as { entry: Entry }).entry.map_pos).toEqual({ x: 0.25, y: 0.1235 });
    expect(
      (await api(cookie, `/${bibleId}/codex/${entry.id}`, "PATCH", { map_pos: { x: 2, y: 0 } })).status,
    ).toBe(400);

    // Retirer la carte ne retire pas les épingles.
    expect((await api(cookie, `/${bibleId}/codex/map`, "DELETE")).status).toBe(200);
    const after = (await (await api(cookie, `/${bibleId}/codex`)).json()) as { map: MapView | null; entries: Entry[] };
    expect(after.map).toBeNull();
    expect(after.entries.find((e) => e.id === entry.id)?.map_pos).toEqual({ x: 0.25, y: 0.1235 });

    const unpinned = await api(cookie, `/${bibleId}/codex/${entry.id}`, "PATCH", { map_pos: null });
    expect(((await unpinned.json()) as { entry: Entry }).entry.map_pos).toBeNull();
  });

  it("refuse la carte d'un autre auteur", async () => {
    const owner = await login("carte-auteur@example.com");
    const other = await login("carte-autre@example.com");
    const bibleId = ((await (await api(owner, "", "POST", { markdown: "# Privé\n\nTexte." })).json()) as {
      id: string;
    }).id;
    expect((await upload(owner, bibleId)).status).toBe(200);
    expect((await upload(other, bibleId)).status).toBe(404);
    expect((await api(other, `/${bibleId}/codex/map`)).status).toBe(404);
  });

  it("part avec la bible", async () => {
    const cookie = await login("carte-suppr@example.com");
    const bibleId = ((await (await api(cookie, "", "POST", { markdown: "# Éphémère\n\nTexte." })).json()) as {
      id: string;
    }).id;
    expect((await upload(cookie, bibleId)).status).toBe(200);
    expect((await api(cookie, `/${bibleId}`, "DELETE")).status).toBe(200);
    const row = await env.DB.prepare(`SELECT 1 FROM codex_maps WHERE bible_id = ?`).bind(bibleId).first();
    expect(row).toBeNull();
  });

  it("ouvre la partie sur le lieu choisi (« Jouer ici »)", async () => {
    const cookie = await login("jouer-ici@example.com");
    const bibleId = ((await (await api(cookie, "", "POST", { markdown: "# Marches\n\nLe Gué gris." })).json()) as {
      id: string;
    }).id;
    const { entry } = (await (
      await api(cookie, `/${bibleId}/codex`, "POST", { kind: "location", name: "Le Gué gris", summary: "Un passage noyé de brume." })
    ).json()) as { entry: Entry };
    const { entry: person } = (await (
      await api(cookie, `/${bibleId}/codex`, "POST", { kind: "character", name: "Odran" })
    ).json()) as { entry: Entry };

    const create = (opening: unknown) =>
      SELF.fetch(`${BASE}/api/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ bible_id: bibleId, format: "oneshot", opening }),
      });
    // Un personnage n'est pas un point de départ ; un id inconnu non plus.
    expect((await create({ entry_id: person.id })).status).toBe(404);
    expect((await create({ entry_id: 42 })).status).toBe(400);

    const res = await create({ entry_id: entry.id });
    expect(res.status).toBe(201);
    const { session_id } = (await res.json()) as { session_id: string };

    mockAnthropicScene(["La brume couvre le gué."], {
      choices: [{ character: "", options: ["J'avance", "J'attends"] }],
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
      location: "Le Gué gris",
      present: [],
      hotspots: [],
    });
    await (
      await SELF.fetch(`${BASE}/api/sessions/${session_id}/setup`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ answers: [] }),
      })
    ).text();
    expect(lastAnthropicPrompt()).toContain(
      "OUVERTURE IMPOSÉE : la scène 1 se passe à « Le Gué gris » (Un passage noyé de brume.)",
    );
  });

  it("dispose les lieux du codex, puis pose toutes les épingles d'un coup", async () => {
    const cookie = await login("carte-gen@example.com");
    const bibleId = ((await (await api(cookie, "", "POST", { markdown: "# Îles\n\nTexte." })).json()) as {
      id: string;
    }).id;
    expect((await api(cookie, `/${bibleId}/codex/map/layout`, "POST", {})).status).toBe(400);

    const mk = async (name: string, summary: string) =>
      ((await (await api(cookie, `/${bibleId}/codex`, "POST", { kind: "location", name, summary })).json()) as {
        entry: Entry;
      }).entry;
    const port = await mk("Port-Sel", "Le grand port, à l'ouest.");
    const pic = await mk("Pic Noir", "Montagne au nord.");
    await api(cookie, `/${bibleId}/codex`, "POST", { kind: "character", name: "Odran" });

    mockAnthropicText(
      JSON.stringify({
        shape: "archipelago",
        places: [
          { id: port.id, x: 0.1, y: 0.5, terrain: "coast" },
          { id: pic.id, x: 0.12, y: 0.51, terrain: "mountain" },
          { id: "inconnu", x: 0.5, y: 0.5, terrain: "plain" },
        ],
      }),
    );
    const res = await api(cookie, `/${bibleId}/codex/map/layout`, "POST", {});
    expect(res.status).toBe(200);
    const { layout } = (await res.json()) as {
      layout: { shape: string; places: Array<{ id: string; x: number; y: number; terrain: string }> };
    };
    expect(layout.shape).toBe("archipelago");
    expect(layout.places.map((p) => p.id).sort()).toEqual([port.id, pic.id].sort());
    const [a, b] = layout.places;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(0.07);
    const sent = JSON.stringify(lastAnthropicRequest());
    expect(sent).toContain("Port-Sel");
    expect(sent).not.toContain("Odran");

    const pins = await api(cookie, `/${bibleId}/codex/map/pins`, "PUT", {
      pins: layout.places.map((p) => ({ id: p.id, x: p.x, y: p.y })),
    });
    expect(pins.status).toBe(200);
    const { entries } = (await pins.json()) as { entries: Entry[] };
    expect(entries.every((e) => e.map_pos)).toBe(true);
    expect((await api(cookie, `/${bibleId}/codex/map/pins`, "PUT", { pins: [{ id: port.id, x: 3, y: 0 }] })).status).toBe(400);
  });

  it("répare une disposition : forme inconnue, terrain inconnu, bords", () => {
    const l = normalizeLayout(
      { shape: "donut", places: [{ id: "a", x: -1, y: 2, terrain: "lava" }, { id: "a", x: 0.5, y: 0.5, terrain: "plain" }] },
      new Set(["a"]),
    );
    expect(l).toEqual({ shape: "continent", places: [{ id: "a", x: 0.06, y: 0.94, terrain: "plain" }] });
  });
});
