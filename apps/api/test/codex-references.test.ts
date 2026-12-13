// Galerie de références dans l'atelier (R5) : images rattachées aux fiches,
// image de fiche tirée d'une référence, thème de l'univers.

import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const BASE = "http://loreforge.test";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);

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

interface Img {
  id: string;
  entry_ids: string[];
  caption: string | null;
}

async function setup(email: string) {
  const cookie = await login(email);
  const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: "# Marches grises\n\nTexte." })).json()) as {
    id: string;
  }).id;
  const entry = async (kind: string, name: string) =>
    ((await (await api(cookie, `/bibles/${bibleId}/codex`, "POST", { kind, name })).json()) as { entry: { id: string } })
      .entry.id;
  const maelle = await entry("character", "Maëlle Varn");
  const gue = await entry("location", "Le Gué gris");
  const board = ((await (await api(cookie, `/bibles/${bibleId}/moodboards`, "POST", { title: "Brumes" })).json()) as {
    id: string;
  }).id;
  const form = new FormData();
  form.append("file", new File([PNG], "brume.png", { type: "image/png" }));
  const img = (await (
    await SELF.fetch(`${BASE}/api/bibles/${bibleId}/moodboards/${board}/images`, {
      method: "POST",
      headers: { cookie },
      body: form,
    })
  ).json()) as Img;
  return { cookie, bibleId, maelle, gue, board, img };
}

const boards = async (cookie: string, bibleId: string) =>
  ((await (await api(cookie, `/bibles/${bibleId}/moodboards`)).json()) as { moodboards: Array<{ images: Img[] }> })
    .moodboards;

describe("références de l'atelier", () => {
  it("rattache une image à des fiches, et nettoie les liens à chaque suppression", async () => {
    const { cookie, bibleId, maelle, gue, board, img } = await setup("refs-liens@example.com");
    expect(img.entry_ids).toEqual([]);
    const path = `/bibles/${bibleId}/moodboards/${board}/images/${img.id}`;

    const res = await api(cookie, path, "PATCH", { entry_ids: [maelle, gue, maelle], caption: " Maëlle au gué " });
    expect(res.status).toBe(200);
    const patched = (await res.json()) as Img;
    expect(patched.entry_ids.sort()).toEqual([maelle, gue].sort());
    expect(patched.caption).toBe("Maëlle au gué");
    expect((await boards(cookie, bibleId))[0].images[0].entry_ids.sort()).toEqual([maelle, gue].sort());

    expect((await api(cookie, path, "PATCH", { entry_ids: ["inconnue"] })).status).toBe(404);
    expect((await api(cookie, path, "PATCH", { entry_ids: "x" })).status).toBe(400);
    expect((await api(cookie, path, "PATCH", {})).status).toBe(400);
    const other = await login("refs-autre@example.com");
    expect((await api(other, path, "PATCH", { entry_ids: [] })).status).toBe(404);

    // Supprimer une fiche retire son lien, pas l'image.
    expect((await api(cookie, `/bibles/${bibleId}/codex/${gue}`, "DELETE")).status).toBe(200);
    expect((await boards(cookie, bibleId))[0].images[0].entry_ids).toEqual([maelle]);

    // Supprimer l'image retire ses liens.
    expect((await api(cookie, path, "DELETE")).status).toBe(200);
    const left = await env.DB.prepare(`SELECT COUNT(*) AS n FROM moodboard_image_entries WHERE bible_id = ?`)
      .bind(bibleId)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("fait d'une référence l'image d'une fiche, en copie", async () => {
    const { cookie, bibleId, maelle, board, img } = await setup("refs-image@example.com");
    const res = await api(cookie, `/bibles/${bibleId}/codex/${maelle}/image/from-reference`, "POST", { image_id: img.id });
    expect(res.status).toBe(200);
    const { entry } = (await res.json()) as { entry: { image_url: string } };
    const served = await SELF.fetch(`${BASE}${entry.image_url}`, { headers: { cookie } });
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG);

    // L'image du tableau peut partir : la fiche garde la sienne.
    await api(cookie, `/bibles/${bibleId}/moodboards/${board}/images/${img.id}`, "DELETE");
    const again = await SELF.fetch(`${BASE}${entry.image_url}`, { headers: { cookie } });
    expect(again.status).toBe(200);
    await again.arrayBuffer();

    expect(
      (await api(cookie, `/bibles/${bibleId}/codex/${maelle}/image/from-reference`, "POST", { image_id: img.id })).status,
    ).toBe(404);
  });

  it("garde un thème d'univers que les nouvelles parties adoptent", async () => {
    const { cookie, bibleId } = await setup("refs-theme@example.com");
    const palette = {
      name: "Brume d'étain",
      mood: "Froid, mouillé",
      colors: {
        void: "#101418",
        nebula: "#1b2229",
        arcane: "#5b7a8c",
        spirit: "#a8c6d4",
        ember: "#c46a3b",
        parchment: "#e8ecef",
        parchment_dim: "#9aa6ad",
        line: "#33414b",
      },
    };
    const put = await api(cookie, `/bibles/${bibleId}/codex/theme`, "PUT", { palette });
    expect(put.status).toBe(200);
    expect(((await put.json()) as { theme: { name: string } }).theme.name).toBe("Brume d'étain");
    const codex = (await (await api(cookie, `/bibles/${bibleId}/codex`)).json()) as { theme: { colors: { void: string } } };
    expect(codex.theme.colors.void).toBe("#101418");
    expect((await api(cookie, `/bibles/${bibleId}/codex/theme`, "PUT", { palette: { colors: {} } })).status).toBe(400);

    const start = async (extra: Record<string, unknown>) => {
      const res = await api(cookie, "/sessions", "POST", { bible_id: bibleId, format: "oneshot", ...extra });
      const { session_id } = (await res.json()) as { session_id: string };
      return ((await (await api(cookie, `/sessions/${session_id}/palette`)).json()) as {
        palette: { name: string } | null;
      }).palette;
    };
    expect((await start({}))?.name).toBe("Brume d'étain");
    expect(await start({ palette: null })).toBeNull();

    await api(cookie, `/bibles/${bibleId}/codex/theme`, "PUT", { palette: null });
    expect(await start({})).toBeNull();
  });
});
