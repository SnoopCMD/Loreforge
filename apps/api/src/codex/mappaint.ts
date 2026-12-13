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
/** Garde-fou de coût : images générées (cartes peintes, portraits, décors…)
 *  par auteur et par jour, tous usages confondus. */
export const MAX_IMAGES_PER_DAY = 30;

/** Style par défaut quand l'auteur n'a rien précisé. */
const DEFAULT_MAP_STYLE = [
  "a cherished illustrated atlas: aged parchment, watercolour washes and fine ink",
  "linework, softly shaded mountain ranges drawn as peaks, forests as tree",
  "canopies, rivers and lakes, deep blue seas with subtle wave hatching and a",
  "gentle vignette",
].join(" ");

const KEEP_GEOGRAPHY = [
  "Keep EXACTLY the same composition: the same coastlines, islands, seas, lakes,",
  "mountains, forests and marshes, at the same positions and the same scale.",
  "Do not add, move or remove landmasses.",
  "No text, no letters, no labels, no names, no compass rose, no frame, no border.",
].join(" ");

export interface PaintRequest {
  /** Titre de l'univers : donne un peu de couleur au pinceau. */
  title: string;
  /** Style visuel de l'univers (réglé dans la galerie), facultatif. */
  artStyle?: string | null;
}

export function buildPaintPrompt({ title, artStyle }: PaintRequest): string {
  const style = cleanArtStyle(artStyle);
  const look = style
    ? `Repaint image 0 as a richly detailed illustrated map of this world, in this visual style: ${style}.`
    : `Repaint image 0 as a richly detailed, hand-painted world map, like ${DEFAULT_MAP_STYLE}.`;
  return `${look} ${KEEP_GEOGRAPHY} The world is called "${title.slice(0, 80)}".`;
}

export const MAX_ART_STYLE = 300;
export function cleanArtStyle(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/\s+/g, " ").trim().slice(0, MAX_ART_STYLE) : "";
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
export const imageQuotaKey = (userId: string, now = Date.now()) =>
  `aiimg:${userId}:${new Date(now).toISOString().slice(0, 10)}`;

/** Lit le compteur du jour : renvoie de quoi le décompter après un succès,
 *  ou null si le quota est atteint. */
export async function takeImageQuota(
  kv: KVNamespace,
  userId: string,
): Promise<{ left: number; commit: () => Promise<void> } | null> {
  const key = imageQuotaKey(userId);
  const used = Number((await kv.get(key)) ?? 0);
  if (used >= MAX_IMAGES_PER_DAY) return null;
  return {
    left: MAX_IMAGES_PER_DAY - used - 1,
    commit: () => kv.put(key, String(used + 1), { expirationTtl: 2 * 24 * 3600 }),
  };
}

/** Appel FLUX.2 klein (multipart), image décodée et typée, ou une erreur. */
export async function runImageModel(
  ai: unknown,
  fields: { prompt: string; width: number; height: number; image?: Blob },
): Promise<{ bytes: Uint8Array; type: string }> {
  const body = new FormData();
  body.append("prompt", fields.prompt);
  if (fields.image) body.append("input_image_0", fields.image);
  body.append("width", String(fields.width));
  body.append("height", String(fields.height));
  // FormData n'expose ni son corps ni sa frontière : on passe par Response.
  const multipart = new Response(body);
  const out = (await (ai as { run: (model: string, input: unknown) => Promise<unknown> }).run(MAP_PAINT_MODEL, {
    multipart: { body: multipart.body, contentType: multipart.headers.get("content-type") },
  })) as { image?: string } | null;
  if (!out?.image) throw new Error("réponse sans image");
  const bytes = base64ToBytes(out.image);
  const type = sniffImageType(bytes);
  if (!type) throw new Error("format d'image inconnu");
  return { bytes, type };
}
