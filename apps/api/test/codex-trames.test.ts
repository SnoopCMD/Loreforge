// Trames (R5) : le type « quest » présenté en trame jouable — « Jouer cette
// trame » pose son fil rouge sur la partie, sans écraser celui du joueur.

import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { composeTrame } from "../src/sessions/trame";
import { KINDS } from "../src/codex/kinds";

const BASE = "http://loreforge.test";

describe("fil rouge tiré d'une trame", () => {
  it("assemble enjeu, déclencheur, étapes et issues", () => {
    expect(
      composeTrame({
        name: "La dette du phare",
        summary: "Résumé.",
        fields: {
          stakes: "Le phare s'éteint pour de bon",
          hook: "Une lettre sans signature",
          objectives: ["Trouver le carnet", "Remonter à la Tour de Vaux"],
          outcomes: ["Le phare rallumé", "Maëlle en fuite"],
        },
      }),
    ).toBe(
      "« La dette du phare » — Le phare s'éteint pour de bon. Déclencheur : Une lettre sans signature. Étapes : 1) Trouver le carnet; 2) Remonter à la Tour de Vaux. Issues possibles : Le phare rallumé / Maëlle en fuite.",
    );
  });

  it("retombe sur le résumé et tient dans la borne du champ libre", () => {
    expect(composeTrame({ name: "X", summary: "Un résumé", fields: {} })).toBe("« X » — Un résumé.");
    const long = composeTrame({
      name: "Longue",
      summary: "",
      fields: { stakes: "Enjeu", objectives: Array.from({ length: 30 }, (_, i) => `Étape numéro ${i} assez détaillée`) },
    });
    expect(long.length).toBeLessThanOrEqual(500);
    expect(long).toContain("1) Étape numéro 0");
    expect(long.endsWith(".")).toBe(true);
  });

  it("présente le type quest comme une trame", () => {
    const spec = KINDS.find((k) => k.kind === "quest")!;
    expect(spec.label).toBe("Trame");
    expect(spec.fields.map((f) => f.key)).toEqual(["stakes", "hook", "objectives", "outcomes", "rewards"]);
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

function api(cookie: string, path: string, method = "GET", body?: unknown): Promise<Response> {
  return SELF.fetch(`${BASE}/api${path}`, {
    method,
    headers: body === undefined ? { cookie } : { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("« Jouer cette trame »", () => {
  it("pose le fil rouge de la trame, sauf si le joueur en donne un", async () => {
    const cookie = await login("jouer-trame@example.com");
    const bibleId = ((await (await api(cookie, "/bibles", "POST", { markdown: "# Marches\n\nLe phare." })).json()) as { id: string }).id;
    const { entry } = (await (
      await api(cookie, `/bibles/${bibleId}/codex`, "POST", {
        kind: "quest",
        name: "La dette du phare",
        summary: "Une vieille dette refait surface.",
        fields: { stakes: "Le phare s'éteint", objectives: "Trouver le carnet\nPayer la dette" },
      })
    ).json()) as { entry: { id: string } };

    const start = async (extra: Record<string, unknown>) => {
      const res = await api(cookie, "/sessions", "POST", { bible_id: bibleId, format: "oneshot", opening: { entry_id: entry.id }, ...extra });
      expect(res.status).toBe(201);
      const { session_id } = (await res.json()) as { session_id: string };
      return ((await (await api(cookie, `/sessions/${session_id}/state`)).json()) as { trame: string | null }).trame;
    };
    expect(await start({})).toBe("« La dette du phare » — Le phare s'éteint. Étapes : 1) Trouver le carnet; 2) Payer la dette.");
    expect(await start({ trame: "Mon propre fil" })).toBe("Mon propre fil");
  });
});
