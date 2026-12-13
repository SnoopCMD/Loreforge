// Générateur de carte (R5), moitié serveur : un appel court lit les lieux du
// codex et décide de la géographie — où va chaque lieu, sur quel terrain, et
// la forme générale du monde. Le terrain lui-même est dessiné dans le
// navigateur, à partir de cette disposition, sans IA ni coût.

import type { EntryRow, LinkRow } from "./db";

export const MAP_LAYOUT_MODEL = "claude-haiku-5-5";
export const MAX_LAYOUT_TOKENS = 4000;
/** Au-delà, la carte devient illisible : les plus détaillés d'abord. */
export const MAX_LAYOUT_PLACES = 40;

export const WORLD_SHAPES = ["continent", "archipelago", "peninsula", "inland"] as const;
export type WorldShape = (typeof WORLD_SHAPES)[number];

export const TERRAINS = [
  "plain",
  "forest",
  "hills",
  "mountain",
  "swamp",
  "desert",
  "snow",
  "coast",
  "island",
  "lake",
] as const;
export type Terrain = (typeof TERRAINS)[number];

export interface PlacedLocation {
  id: string;
  x: number;
  y: number;
  terrain: Terrain;
}

export interface MapLayout {
  shape: WorldShape;
  places: PlacedLocation[];
}

export const MAP_LAYOUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["shape", "places"],
  properties: {
    shape: { type: "string", enum: [...WORLD_SHAPES] },
    places: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "x", "y", "terrain"],
        properties: {
          id: { type: "string" },
          x: { type: "number", description: "0 = bord ouest, 1 = bord est." },
          y: { type: "number", description: "0 = bord nord, 1 = bord sud." },
          terrain: { type: "string", enum: [...TERRAINS] },
        },
      },
    },
  },
} as const;

export const MAP_LAYOUT_PROMPT = `Tu es cartographe d'un monde de fiction. On te donne les lieux de ce monde
(nom, résumé, ambiance, liens entre eux). Tu en déduis une géographie
plausible et COHÉRENTE avec ce qui est écrit, puis tu places chaque lieu.

- shape : la forme du monde. « continent » (une grande terre entourée de mer),
  « archipelago » (des îles), « peninsula » (une terre ouverte sur la mer d'un
  côté), « inland » (presque que des terres, sans grand littoral). Choisis
  d'après les indices (ports, îles, mer, steppes…).
- Pour chaque lieu, x et y entre 0.08 et 0.92 (0,0 = coin nord-ouest), et son
  terrain : plain, forest, hills, mountain, swamp, desert, snow, coast (au bord
  de la mer : port, falaise, plage), island (seul en mer), lake (au bord d'un
  lac).
- Respecte les indices du texte : nord/sud/est/ouest, « au pied de »,
  « à deux jours de », « de l'autre côté de la mer », les lieux liés proches
  les uns des autres. Sans indice, répartis les lieux de façon naturelle, en
  évitant qu'ils se touchent (au moins 0.08 d'écart).
- Garde les identifiants exacts. Un lieu manquant reste à placer à la main.`;

const field = (fields: Record<string, unknown>, key: string): string => {
  const v = fields[key];
  return Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "";
};

export function buildMapLayoutMessage(
  title: string,
  locations: EntryRow[],
  links: LinkRow[],
): string {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const lines = locations.map((l) => {
    let fields: Record<string, unknown> = {};
    try {
      fields = JSON.parse(l.fields_json) as Record<string, unknown>;
    } catch {
      // champs illisibles : on s'en passe
    }
    const bits = [
      l.summary,
      field(fields, "ambiance"),
      field(fields, "dangers"),
      l.body_md.replace(/\s+/g, " ").slice(0, 280),
    ].filter((b) => b.trim());
    return `- [${l.id}] ${l.name}${bits.length ? ` : ${bits.join(" · ")}` : ""}`;
  });
  const routes = links
    .filter((k) => byId.has(k.from_id) && byId.has(k.to_id))
    .map((k) => `- ${byId.get(k.from_id)!.name} → ${k.relation || "lié à"} → ${byId.get(k.to_id)!.name}`);
  return [
    `Monde : ${title}`,
    "",
    "Lieux :",
    ...lines,
    ...(routes.length ? ["", "Liens entre lieux :", ...routes] : []),
  ].join("\n");
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Filtre et répare la réponse : ids connus seulement, coordonnées bornées,
 * lieux trop proches écartés l'un de l'autre (les épingles se chevauchaient).
 */
export function normalizeLayout(raw: unknown, knownIds: Set<string>): MapLayout {
  const r = (raw ?? {}) as { shape?: unknown; places?: unknown };
  const shape = (WORLD_SHAPES as readonly string[]).includes(r.shape as string)
    ? (r.shape as WorldShape)
    : "continent";
  const seen = new Set<string>();
  const places: PlacedLocation[] = [];
  for (const row of Array.isArray(r.places) ? r.places : []) {
    const p = (row ?? {}) as Record<string, unknown>;
    const id = typeof p.id === "string" ? p.id : "";
    const x = Number(p.x);
    const y = Number(p.y);
    if (!knownIds.has(id) || seen.has(id) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    seen.add(id);
    const terrain = (TERRAINS as readonly string[]).includes(p.terrain as string)
      ? (p.terrain as Terrain)
      : "plain";
    places.push({ id, x: clamp(x, 0.06, 0.94), y: clamp(y, 0.06, 0.94), terrain });
  }
  // Quelques passes d'écartement : deux lieux à moins de MIN se repoussent.
  const MIN = 0.07;
  for (let pass = 0; pass < 6; pass++) {
    let moved = false;
    for (let i = 0; i < places.length; i++) {
      for (let j = i + 1; j < places.length; j++) {
        const a = places[i];
        const b = places[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d >= MIN) continue;
        moved = true;
        const push = (MIN - d) / 2 + 0.002;
        const ux = d ? dx / d : 1;
        const uy = d ? dy / d : 0;
        a.x = clamp(a.x - ux * push, 0.06, 0.94);
        a.y = clamp(a.y - uy * push, 0.06, 0.94);
        b.x = clamp(b.x + ux * push, 0.06, 0.94);
        b.y = clamp(b.y + uy * push, 0.06, 0.94);
      }
    }
    if (!moved) break;
  }
  for (const p of places) {
    p.x = Math.round(p.x * 10000) / 10000;
    p.y = Math.round(p.y * 10000) / 10000;
  }
  return { shape, places };
}
