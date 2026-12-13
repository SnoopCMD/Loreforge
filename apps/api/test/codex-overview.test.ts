// Vue d'ensemble de l'univers (R5) : synthèse rédigée à la demande, stockée,
// signalée « à mettre à jour » quand le codex change, quota quotidien.

import { env, SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicRequest,
  mockAnthropicText,
} from "./anthropic-mock";
import { parseOverview } from "../src/codex/overview";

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
  return SELF.fetch(`${BASE}/api${path}`, {
    method,
    headers: body === undefined ? { cookie } : { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const OUTPUT = {
  tagline: "Un fleuve de brume où chaque passage se paie.",
  pitch: "Les Marches grises vivent au rythme du gué. On y joue des passeurs, des gardes et des fugitifs.",
  parts: [
    { title: "Le gué et ses passeurs", icon: "map", body_md: "Le **Gué gris** est le seul passage.", entries: ["Le Gué gris", "Inconnu"] },
    { title: "Celle qui garde", icon: "pas-une-icone", body_md: "Maëlle Varn tient le gué.", entries: ["Maëlle Varn"] },
    { title: "", icon: "map", body_md: "partie sans titre, écartée", entries: [] },
  ],
  threads: ["Qui a éteint le Phare ?", ""],
};

describe("vue d'ensemble", () => {
  it("rédige, stocke, puis signale quand le codex a changé", async () => {
    const cookie = await login("overview@example.com");
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: "# Marches grises\n\nLe gué, la brume, la garde." })).json()) as { id: string }).id;
    await api(cookie, `/bibles/${bibleId}/codex`, "POST", { kind: "location", name: "Le Gué gris", summary: "Un passage noyé." });
    const { entry } = (await (await api(cookie, `/bibles/${bibleId}/codex`, "POST", { kind: "character", name: "Maëlle Varn" })).json()) as { entry: { id: string } };

    const empty = (await (await api(cookie, `/bibles/${bibleId}/codex/overview`)).json()) as { overview: null; stale: boolean; sessions: unknown[]; writing: unknown[] };
    expect(empty.overview).toBeNull();
    expect(empty.stale).toBe(false);
    expect(empty.sessions).toEqual([]);

    mockAnthropicText(JSON.stringify(OUTPUT));
    const res = await api(cookie, `/bibles/${bibleId}/codex/overview/generate`, "POST");
    expect(res.status).toBe(200);
    const { overview } = (await res.json()) as { overview: { parts: Array<{ title: string; icon: string; entries: string[] }>; threads: string[] } };
    // Parties vides écartées, icône inconnue remplacée, noms hors codex filtrés.
    expect(overview.parts.map((p) => p.title)).toEqual(["Le gué et ses passeurs", "Celle qui garde"]);
    expect(overview.parts[0].entries).toEqual(["Le Gué gris"]);
    expect(overview.parts[1].icon).toBe("feather");
    expect(overview.threads).toEqual(["Qui a éteint le Phare ?"]);

    const req = lastAnthropicRequest();
    expect(req?.model).toBe("claude-sonnet-5-5");
    expect(JSON.stringify(req?.messages)).toContain("Le gué, la brume, la garde.");
    expect(JSON.stringify(req?.messages)).toContain("Maëlle Varn");

    const fresh = (await (await api(cookie, `/bibles/${bibleId}/codex/overview`)).json()) as { overview: { tagline: string }; stale: boolean };
    expect(fresh.overview.tagline).toBe(OUTPUT.tagline);
    expect(fresh.stale).toBe(false);

    await new Promise((r) => setTimeout(r, 5));
    await api(cookie, `/bibles/${bibleId}/codex/${entry.id}`, "PATCH", { summary: "Capitaine de la garde." });
    const later = (await (await api(cookie, `/bibles/${bibleId}/codex/overview`)).json()) as { stale: boolean };
    expect(later.stale).toBe(true);

    const other = await login("overview-autre@example.com");
    expect((await api(other, `/bibles/${bibleId}/codex/overview`)).status).toBe(404);
  });

  it("refuse au-delà du quota quotidien, sans appeler le modèle", async () => {
    const cookie = await login("overview-quota@example.com");
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: "# Quota\n\nTexte." })).json()) as { id: string }).id;
    const me = (await (await api(cookie, "/auth/me")).json()) as { user?: { id: string }; id?: string };
    const uid = me.user?.id ?? me.id;
    await env.CACHE.put(`overview:${uid}:${new Date().toISOString().slice(0, 10)}`, "10");
    expect((await api(cookie, `/bibles/${bibleId}/codex/overview/generate`, "POST")).status).toBe(429);
  });

  it("parseOverview rejette une sortie sans partie exploitable", () => {
    expect(parseOverview({ tagline: "x", pitch: "y", parts: [], threads: [] }, new Set(), 1)).toBeNull();
    expect(parseOverview({ tagline: "", pitch: "y", parts: [{ title: "a", icon: "map", body_md: "b", entries: [] }] }, new Set(), 1)).toBeNull();
  });
});
