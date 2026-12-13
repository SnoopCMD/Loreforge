// Rendu peint de la carte générée (R5) : le dessin repart repeint, même géographie.

import { env, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";
import { buildPaintPrompt, paintSize, sniffImageType, MAX_IMAGES_PER_DAY } from "../src/codex/mappaint";

const BASE = "http://loreforge.test";
const JPEG_B64 = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4));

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

async function newBible(cookie: string): Promise<string> {
  const res = await SELF.fetch(`${BASE}/api/bibles`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ markdown: "# Marches grises\n\nTexte." }),
  });
  return ((await res.json()) as { id: string }).id;
}

function paint(cookie: string, bibleId: string, type = "image/jpeg"): Promise<Response> {
  const form = new FormData();
  form.append("file", new File([new Uint8Array([0xff, 0xd8, 0xff, 1, 2])], "dessin.jpg", { type }));
  form.append("width", "504");
  form.append("height", "360");
  return SELF.fetch(`${BASE}/api/bibles/${bibleId}/codex/map/paint`, { method: "POST", headers: { cookie }, body: form });
}

const bindings = env as unknown as { AI?: unknown };
let calls: Array<{ model: string; input: unknown; form?: FormData }> = [];
function fakeAi(answer: unknown) {
  calls = [];
  bindings.AI = {
    run: async (model: string, input: unknown) => {
      const mp = (input as { multipart?: { body: ReadableStream; contentType: string } }).multipart;
      const form = mp ? await new Response(mp.body, { headers: { "content-type": mp.contentType } }).formData() : undefined;
      calls.push({ model, input, form });
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}
afterEach(() => {
  delete bindings.AI;
});

describe("peinture de la carte", () => {
  it("garde le rapport du dessin, en côtés multiples de 16", () => {
    expect(paintSize(1400, 1000)).toEqual({ width: 1344, height: 960 });
    expect(paintSize(700, 1100)).toEqual({ width: 848, height: 1344 });
    expect(paintSize(NaN, 0)).toEqual({ width: 1344, height: 960 });
  });

  it("demande de garder la géographie, sans texte, dans le style de l'univers", () => {
    const p = buildPaintPrompt({ title: "Marches grises", artStyle: "  néon,   science-fiction rétro " });
    expect(p).toMatch(/same coastlines/);
    expect(p).toMatch(/No text/);
    expect(p).toContain("Marches grises");
    expect(p).toContain("néon, science-fiction rétro");
    expect(p).not.toMatch(/parchment/);
    // Sans style : l'atlas sur parchemin par défaut.
    expect(buildPaintPrompt({ title: "X" })).toMatch(/parchment/);
  });

  it("reconnaît le format de l'image rendue", () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe("image/png");
    expect(sniffImageType(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });

  it("répond 503 sans Workers AI", async () => {
    const cookie = await login("peinture-off@example.com");
    const bibleId = await newBible(cookie);
    const res = await paint(cookie, bibleId);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("ai_unavailable");
  });

  it("renvoie l'image peinte et décompte le quota", async () => {
    const cookie = await login("peinture@example.com");
    const bibleId = await newBible(cookie);
    fakeAi({ image: JPEG_B64 });
    const res = await paint(cookie, bibleId);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("x-images-left")).toBe(String(MAX_IMAGES_PER_DAY - 1));
    expect(new Uint8Array(await res.arrayBuffer())[0]).toBe(0xff);
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe("@cf/black-forest-labs/flux-2-klein-9b");
    const mp = (calls[0].input as { multipart: { body: ReadableStream; contentType: string } }).multipart;
    expect(mp.contentType).toMatch(/^multipart\/form-data; boundary=/);
    const sent = calls[0].form!;
    expect(sent.get("width")).toBe("1344");
    expect(sent.get("height")).toBe("960");
    expect(sent.get("input_image_0")).toBeInstanceOf(File);
  });

  it("refuse un fichier non image, un univers d'autrui, et au-delà du quota", async () => {
    const cookie = await login("peinture-garde@example.com");
    const bibleId = await newBible(cookie);
    fakeAi({ image: JPEG_B64 });
    expect((await paint(cookie, bibleId, "text/plain")).status).toBe(400);
    const other = await login("peinture-autre@example.com");
    expect((await paint(other, bibleId)).status).toBe(404);
    expect(calls).toHaveLength(0);

    const day = new Date().toISOString().slice(0, 10);
    const me = (await (await SELF.fetch(`${BASE}/api/auth/me`, { headers: { cookie } })).json()) as { user: { id: string } };
    await env.CACHE.put(`aiimg:${me.user.id}:${day}`, String(MAX_IMAGES_PER_DAY));
    const res = await paint(cookie, bibleId);
    expect(res.status).toBe(429);
    expect(calls).toHaveLength(0);
  });

  it("signale un échec du modèle sans décompter", async () => {
    const cookie = await login("peinture-ko@example.com");
    const bibleId = await newBible(cookie);
    fakeAi(new Error("boom"));
    expect((await paint(cookie, bibleId)).status).toBe(502);
    fakeAi({});
    const res = await paint(cookie, bibleId);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: string }).error).toBe("paint_failed");
  });
});
