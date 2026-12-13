// Galerie d'assets (R5) : style visuel de l'univers, image générée par fiche.

import { env, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { buildEntityImagePrompt, entityImageSize } from "../src/codex/entityart";

const BASE = "http://loreforge.test";
const PNG_B64 = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2));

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

async function setup(email: string) {
  const cookie = await login(email);
  const bibleId = ((await (await api(cookie, "", "POST", { markdown: "# Marches grises\n\nTexte." })).json()) as {
    id: string;
  }).id;
  const res = await api(cookie, `/${bibleId}/codex`, "POST", {
    kind: "character",
    name: "Maëlle Varn",
    summary: "Passeuse du gué, méfiante.",
    fields: { appearance: "Cheveux gris tressés, cape huilée", secret: "Elle a noyé son frère" },
  });
  const entryId = ((await res.json()) as { entry: { id: string } }).entry.id;
  return { cookie, bibleId, entryId };
}

const bindings = env as unknown as { AI?: unknown };
let prompts: string[] = [];
let sizes: string[] = [];
function fakeAi(answer: unknown) {
  prompts = [];
  sizes = [];
  bindings.AI = {
    run: async (_model: string, input: unknown) => {
      const mp = (input as { multipart: { body: ReadableStream; contentType: string } }).multipart;
      const form = await new Response(mp.body, { headers: { "content-type": mp.contentType } }).formData();
      prompts.push(String(form.get("prompt")));
      sizes.push(`${form.get("width")}x${form.get("height")}`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}
afterEach(() => {
  delete bindings.AI;
});

describe("galerie d'assets", () => {
  it("cadre l'image selon le type, sans le secret du personnage", () => {
    expect(entityImageSize("character")).toEqual({ width: 768, height: 1024 });
    expect(entityImageSize("location")).toEqual({ width: 1344, height: 768 });
    const p = buildEntityImagePrompt(
      {
        kind: "character",
        name: "Maëlle",
        summary: "Passeuse.",
        body_md: "## Histoire\n\nElle **connaît** chaque pierre du gué. Elle ne sourit jamais.",
        fields: { appearance: "Cape huilée", secret: "Noyade" },
      },
      { title: "Marches", artStyle: "gravure sur cuivre" },
    );
    expect(p).toMatch(/^Character portrait/);
    expect(p).toContain("Cape huilée");
    expect(p).toContain("Elle connaît chaque pierre du gué.");
    expect(p).not.toContain("Noyade");
    expect(p).toContain("Visual style: gravure sur cuivre.");
    expect(p).toMatch(/No text/);
  });

  it("enregistre le style visuel et le renvoie avec le codex", async () => {
    const { cookie, bibleId } = await setup("galerie-style@example.com");
    expect(((await (await api(cookie, `/${bibleId}/codex`)).json()) as { art_style: unknown }).art_style).toBeNull();
    const put = await api(cookie, `/${bibleId}/codex/style`, "PUT", { art_style: "  aquarelle,  tons froids " });
    expect(await put.json()).toEqual({ art_style: "aquarelle, tons froids" });
    expect(((await (await api(cookie, `/${bibleId}/codex`)).json()) as { art_style: unknown }).art_style).toBe(
      "aquarelle, tons froids",
    );
    expect((await api(cookie, `/${bibleId}/codex/style`, "PUT", { art_style: 3 })).status).toBe(400);
    expect(await (await api(cookie, `/${bibleId}/codex/style`, "PUT", { art_style: "" })).json()).toEqual({
      art_style: null,
    });
    const other = await login("galerie-autre@example.com");
    expect((await api(other, `/${bibleId}/codex/style`, "PUT", { art_style: "x" })).status).toBe(404);
  });

  it("propose une image pour une fiche, dans le style de l'univers, sans l'enregistrer", async () => {
    const { cookie, bibleId, entryId } = await setup("galerie-gen@example.com");
    await api(cookie, `/${bibleId}/codex/style`, "PUT", { art_style: "néon rétro" });
    fakeAi({ image: PNG_B64 });
    const res = await api(cookie, `/${bibleId}/codex/${entryId}/image/generate`, "POST");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-images-left")).toBe("29");
    await res.arrayBuffer();
    expect(sizes).toEqual(["768x1024"]);
    expect(prompts[0]).toContain("Maëlle Varn");
    expect(prompts[0]).toContain("Cheveux gris tressés");
    expect(prompts[0]).toContain("néon rétro");
    expect(prompts[0]).not.toContain("noyé");
    // Rien n'est posé sur la fiche tant que l'auteur ne garde pas l'image.
    const codex = (await (await api(cookie, `/${bibleId}/codex`)).json()) as {
      entries: Array<{ id: string; image_url: string | null }>;
    };
    expect(codex.entries.find((e) => e.id === entryId)?.image_url).toBeNull();
  });

  it("refuse sans IA, sur une fiche inconnue, au-delà du quota, et signale un échec", async () => {
    const { cookie, bibleId, entryId } = await setup("galerie-garde@example.com");
    expect((await api(cookie, `/${bibleId}/codex/${entryId}/image/generate`, "POST")).status).toBe(503);
    fakeAi(new Error("boom"));
    expect((await api(cookie, `/${bibleId}/codex/nope/image/generate`, "POST")).status).toBe(404);
    const failed = await api(cookie, `/${bibleId}/codex/${entryId}/image/generate`, "POST");
    expect(failed.status).toBe(502);
    expect(((await failed.json()) as { error: string }).error).toBe("image_failed");

    const me = (await (await SELF.fetch(`${BASE}/api/auth/me`, { headers: { cookie } })).json()) as {
      user: { id: string };
    };
    await env.CACHE.put(`aiimg:${me.user.id}:${new Date().toISOString().slice(0, 10)}`, "30");
    fakeAi({ image: PNG_B64 });
    const res = await api(cookie, `/${bibleId}/codex/${entryId}/image/generate`, "POST");
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toBe("image_quota");
    expect(prompts).toHaveLength(0);
  });
});
