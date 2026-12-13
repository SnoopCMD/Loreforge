// Rendu « peint » de la carte générée (R5). Le navigateur dessine la
// géographie (côtes, reliefs, lieux) ; ce module la confie à un modèle
// d'image qui la REPEINT en gardant les formes. Les épingles, posées en
// fractions de l'image, restent donc à leur place.

/** FLUX.2 [klein] 9B (Workers AI) : édition d'après une image de référence,
 *  4 étapes fixes, ~0,015 $ le premier mégapixel. */
export const MAP_PAINT_MODEL = "@cf/black-forest-labs/flux-2-klein-9b";

/** Les images d'entrée du modèle doivent rester sous 512 × 512. */
export const PAINT_INPUT_MAX_SIDE = 504;
/** Le dessin envoyé : une miniature, jamais plus lourde que ça. */
export const PAINT_INPUT_MAX_BYTES = 2 * 1024 * 1024;
/** Côté long de l'image peinte (≈ 1,3 Mpx pour un format 7:5). */
export const PAINT_OUTPUT_LONG_SIDE = 1344;
/** Garde-fou de coût : peintures par auteur et par jour. */
export const MAX_PAINTS_PER_DAY = 20;

const STYLE = [
  "Repaint image 0 as a richly detailed, hand-painted fantasy world map, like a",
  "cherished illustrated atlas: aged parchment, watercolour washes and fine ink",
  "linework, softly shaded mountain ranges drawn as peaks, forests as tree",
  "canopies, rivers and lakes, deep blue seas with subtle wave hatching and a",
  "gentle vignette.",
  "Keep EXACTLY the same composition: the same coastlines, islands, seas, lakes,",
  "mountains, forests and marshes, at the same positions and the same scale.",
  "Do not add, move or remove landmasses.",
  "No text, no letters, no labels, no names, no compass rose, no frame, no border.",
].join(" ");

export interface PaintRequest {
  /** Titre de l'univers : donne un peu de couleur au pinceau. */
  title: string;
  /** Ambiance libre (facultatif), en quelques mots. */
  mood?: string;
}

export function buildPaintPrompt({ title, mood }: PaintRequest): string {
  const flavour = [`The world is called "${title.slice(0, 80)}".`];
  const m = mood?.trim().slice(0, 160);
  if (m) flavour.push(`Mood and palette: ${m}.`);
  return `${STYLE} ${flavour.join(" ")}`;
}

/** Taille de sortie : même rapport que le dessin, côtés multiples de 16. */
export function paintSize(width: number, height: number): { width: number; height: number } {
  const w = Number.isFinite(width) && width > 0 ? width : 1400;
  const h = Number.isFinite(height) && height > 0 ? height : 1000;
  const ratio = Math.min(3, Math.max(1 / 3, w / h));
  const long = PAINT_OUTPUT_LONG_SIDE;
  const round16 = (v: number) => Math.max(256, Math.round(v / 16) * 16);
  return ratio >= 1
    ? { width: round16(long), height: round16(long / ratio) }
    : { width: round16(long * ratio), height: round16(long) };
}

/** Type d'image d'après ses premiers octets (le modèle ne le dit pas). */
export function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57) {
    return "image/webp";
  }
  return null;
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/^data:[^,]*,/, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Clé KV du compteur quotidien d'un auteur. */
export const paintQuotaKey = (userId: string, now = Date.now()) =>
  `mappaint:${userId}:${new Date(now).toISOString().slice(0, 10)}`;
