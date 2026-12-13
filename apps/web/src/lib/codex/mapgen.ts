// Générateur de terrain (R5), moitié navigateur. Le serveur a décidé de la
// géographie (forme du monde, position et terrain de chaque lieu) ; ici on
// dessine un relief qui la respecte : une montagne soulève le sol, une île se
// creuse une mer autour d'elle, un marais s'aplatit et s'humidifie… Puis un
// rendu de carte ancienne : ombrage, trait de côte, pictogrammes, papier.
// Déterministe pour une graine donnée : « Autre tirage » change la graine.

export type WorldShape = "continent" | "archipelago" | "peninsula" | "inland";
export type Terrain =
  | "plain"
  | "forest"
  | "hills"
  | "mountain"
  | "swamp"
  | "desert"
  | "snow"
  | "coast"
  | "island"
  | "lake";

export interface LayoutPlace {
  id: string;
  x: number;
  y: number;
  terrain: Terrain;
}

export interface MapLayout {
  shape: WorldShape;
  places: LayoutPlace[];
}

// ── Hasard reproductible ──

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bruit simplex 2D (Gustavson), table de permutation tirée de la graine. */
function simplex(rand: () => number): (x: number, y: number) => number {
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256).map((_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const GX = [1, -1, 1, -1, 1, -1, 0, 0];
  const GY = [1, 1, -1, -1, 0, 0, 1, -1];
  const F2 = 0.5 * (Math.sqrt(3) - 1);
  const G2 = (3 - Math.sqrt(3)) / 6;
  return (xin, yin) => {
    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2;
    const y2 = y0 - 1 + 2 * G2;
    const ii = i & 255;
    const jj = j & 255;
    let n = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 > 0) {
      const g = perm[ii + perm[jj]] & 7;
      t0 *= t0;
      n += t0 * t0 * (GX[g] * x0 + GY[g] * y0);
    }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 > 0) {
      const g = perm[ii + i1 + perm[jj + j1]] & 7;
      t1 *= t1;
      n += t1 * t1 * (GX[g] * x1 + GY[g] * y1);
    }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 > 0) {
      const g = perm[ii + 1 + perm[jj + 1]] & 7;
      t2 *= t2;
      n += t2 * t2 * (GX[g] * x2 + GY[g] * y2);
    }
    return 70 * n; // ≈ [-1, 1]
  };
}

function fbm(noise: (x: number, y: number) => number, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * f, y * f);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const C = {
  deep: hex("#21495a"),
  sea: hex("#3c6f7d"),
  shallow: hex("#6f9c9c"),
  sand: hex("#d6c393"),
  plain: hex("#a7a764"),
  grass: hex("#7f9150"),
  forest: hex("#4f6a3a"),
  swamp: hex("#5e6b47"),
  desert: hex("#d4b77c"),
  hills: hex("#a39467"),
  rock: hex("#8b7a62"),
  snow: hex("#eee9dc"),
  ink: hex("#3a2f22"),
  paper: hex("#e9dcbc"),
};

// ── Relief ──

interface Fields {
  w: number;
  h: number;
  elev: Float32Array;
  moist: Float32Array;
  cold: Float32Array;
}

/** Influence gaussienne d'un lieu, en unités corrigées de l'aspect. */
function gauss(dx: number, dy: number, sigma: number): number {
  return Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
}

function buildFields(layout: MapLayout, seed: number, w: number, h: number): Fields {
  const rand = mulberry32(seed);
  const n1 = simplex(rand);
  const n2 = simplex(rand);
  const n3 = simplex(rand);
  const aspect = w / h;
  const side = Math.floor(rand() * 4); // péninsule : côté de la terre ferme
  const elev = new Float32Array(w * h);
  const moist = new Float32Array(w * h);
  const cold = new Float32Array(w * h);
  const freq = layout.shape === "archipelago" ? 3.4 : 2.3;
  const places = layout.places;

  for (let py = 0; py < h; py++) {
    const v = py / (h - 1);
    for (let px = 0; px < w; px++) {
      const u = px / (w - 1);
      const nx = u * aspect;
      const ny = v;
      const base = fbm(n1, nx * freq, ny * freq, 6);
      let mask: number;
      switch (layout.shape) {
        case "archipelago": {
          const edge = Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) * 2;
          mask = -0.12 - 0.35 * edge * edge;
          break;
        }
        case "peninsula": {
          const along = [v, 1 - u, 1 - v, u][side]; // 0 du côté de la terre ferme
          const across = side % 2 === 0 ? u : v;
          mask = 0.45 - 1.0 * Math.pow(along, 1.6) - 1.1 * (across - 0.5) * (across - 0.5);
          break;
        }
        case "inland": {
          const edge = Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) * 2;
          mask = 0.32 - 0.25 * Math.pow(edge, 6);
          break;
        }
        default: {
          const du = (u - 0.5) * 1.25;
          const dv = (v - 0.5) * 1.25;
          mask = 0.42 - 2.1 * (du * du + dv * dv);
        }
      }
      let e = base * 0.5 + mask;
      let m = fbm(n2, nx * 1.8 + 7, ny * 1.8 + 3, 4) * 0.5 + 0.5;
      let c = smooth(0.15, 0.0, v) * 0.35; // le grand nord est plus froid
      // Bruit de déchiquetage, calculé seulement près d'un lieu : sans lui,
      // la zone qu'un lieu modèle sortait en disque parfait.
      let rag = -1;
      // Lacs creusés APRÈS le plancher « pieds au sec » : sinon il les comblait.
      let lakeCut = 0;

      for (const p of places) {
        const dx = (u - p.x) * aspect;
        const dy = v - p.y;
        // Au-delà de ~4 sigma, l'influence est nulle : on ne calcule rien.
        if (dx * dx + dy * dy > 0.3) continue;
        if (rag < 0) rag = fbm(n3, nx * 9 + 11, ny * 9 - 5, 3) * 0.5 + 0.5;
        const jag = 0.45 + 1.1 * rag;
        switch (p.terrain) {
          case "mountain": {
            const g = gauss(dx, dy, 0.075);
            const ridge = 1 - Math.abs(fbm(n3, nx * 6, ny * 6, 3));
            e += g * (0.55 + 0.3 * ridge);
            break;
          }
          case "hills":
            e += gauss(dx, dy, 0.08) * 0.22;
            break;
          case "island": {
            e = lerp(e, -0.32, Math.min(1, gauss(dx, dy, 0.12) * 0.9 * jag));
            break;
          }
          case "coast": {
            // Une baie creusée du côté du bord de carte le plus proche : le
            // lieu a la mer à sa porte, quel que soit le relief alentour.
            const g = Math.min(1, gauss(dx, dy, 0.07) * jag);
            e = lerp(e, 0.07 + base * 0.3, g * 0.85);
            const ex = p.x - 0.5;
            const ey = p.y - 0.5;
            const len = Math.hypot(ex, ey) || 1;
            const bx = dx - (ex / len) * 0.07 * aspect;
            const by = dy - (ey / len) * 0.07;
            e -= gauss(bx, by, 0.055) * 0.55;
            break;
          }
          case "swamp": {
            const g = Math.min(1, gauss(dx, dy, 0.08) * jag);
            e = lerp(e, 0.05 + base * 0.08, g * 0.8);
            m += g * 0.6;
            break;
          }
          case "lake": {
            // Des basses terres autour, et le lac juste à côté du lieu.
            e = lerp(e, 0.14 + base * 0.1, Math.min(1, gauss(dx, dy, 0.09) * jag) * 0.7);
            lakeCut = Math.max(lakeCut, Math.min(1, gauss(dx - 0.06 * aspect, dy - 0.01, 0.048) * (0.7 + 0.6 * rag)));
            break;
          }
          case "forest":
            m += gauss(dx, dy, 0.1) * 0.45;
            break;
          case "desert":
            m -= gauss(dx, dy, 0.13) * 0.65;
            break;
          case "snow":
            c += gauss(dx, dy, 0.13) * 0.9;
            e += gauss(dx, dy, 0.1) * 0.12;
            break;
          case "plain":
            break;
        }
        // Chaque lieu a les pieds au sec, même au milieu d'une mer.
        // Seulement tout près du lieu : plus loin, ce plancher infime ramenait
        // toute la mer alentour au niveau de la grève.
        const keep = p.terrain === "island" ? gauss(dx, dy, 0.04) * 0.26 : gauss(dx, dy, 0.035) * 0.14;
        if (keep > 0.03 && e < keep) {
          // Bord irrégulier : sans bruit, l'îlot sortait parfaitement rond.
          const ragged = keep * (0.55 + 0.9 * rag);
          if (e < ragged) e = ragged;
        }
      }
      if (lakeCut > 0) e = lerp(e, -0.12, lakeCut);
      const i = py * w + px;
      elev[i] = e;
      moist[i] = clamp(m);
      cold[i] = clamp(c + smooth(0.55, 0.85, e) * 0.6);
    }
  }
  return { w, h, elev, moist, cold };
}

function landColor(e: number, m: number, c: number): RGB {
  // Basses terres : désert ← plaine → prairie → forêt, selon l'humidité.
  let col: RGB =
    m < 0.35
      ? mix(C.desert, C.plain, smooth(0.18, 0.35, m))
      : m < 0.6
        ? mix(C.plain, C.grass, smooth(0.35, 0.6, m))
        : mix(C.grass, C.forest, smooth(0.6, 0.78, m));
  if (m > 0.85 && e < 0.12) col = mix(col, C.swamp, smooth(0.85, 1, m));
  col = mix(C.sand, col, smooth(0.0, 0.035, e)); // grève
  col = mix(col, C.hills, smooth(0.32, 0.48, e));
  col = mix(col, C.rock, smooth(0.5, 0.66, e));
  col = mix(col, C.snow, Math.max(smooth(0.72, 0.84, e), smooth(0.45, 0.7, c)));
  return col;
}

function seaColor(e: number): RGB {
  const depth = clamp(-e / 0.45);
  return depth < 0.12 ? mix(C.shallow, C.sea, depth / 0.12) : mix(C.sea, C.deep, smooth(0.12, 1, depth));
}

// ── Rendu ──

export interface GenerateOptions {
  seed: number;
  width?: number;
  height?: number;
}

export function generateMap(layout: MapLayout, opts: GenerateOptions): HTMLCanvasElement {
  const W = opts.width ?? 1400;
  const H = opts.height ?? 1000;
  const f = buildFields(layout, opts.seed, W, H);
  const rand = mulberry32(opts.seed ^ 0x9e3779b9);
  const grain = simplex(rand);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const E = f.elev;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const e = E[i];
      let col: RGB;
      if (e < 0) {
        col = seaColor(e);
        // Écume claire le long des côtes.
        if (e > -0.025) col = mix(col, C.shallow, 0.5);
      } else {
        col = landColor(e, f.moist[i], f.cold[i]);
        // Ombrage du relief, lumière du nord-ouest.
        const a = E[Math.max(0, y - 1) * W + Math.max(0, x - 1)];
        const b = E[Math.min(H - 1, y + 1) * W + Math.min(W - 1, x + 1)];
        const shade = clamp(1 + (a - b) * 9, 0.72, 1.22);
        col = [col[0] * shade, col[1] * shade, col[2] * shade];
        // Trait de côte.
        const coast =
          (x > 0 && E[i - 1] < 0) || (x < W - 1 && E[i + 1] < 0) || (y > 0 && E[i - W] < 0) || (y < H - 1 && E[i + W] < 0);
        if (coast) col = mix(col, C.ink, 0.75);
      }
      // Papier : grain fin et taches lentes.
      const g = grain(x * 0.9, y * 0.9) * 0.04 + grain(x * 0.008, y * 0.008) * 0.07;
      col = mix(col, C.paper, 0.12 + g);
      const k = 4 * i;
      d[k] = clamp(col[0], 0, 255);
      d[k + 1] = clamp(col[1], 0, 255);
      d[k + 2] = clamp(col[2], 0, 255);
      d[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  drawGlyphs(ctx, f, rand);
  drawFrame(ctx, W, H);
  return canvas;
}

/** Pictogrammes : massifs en relief et bosquets, sur une grille irrégulière. */
function drawGlyphs(ctx: CanvasRenderingContext2D, f: Fields, rand: () => number): void {
  const { w, h, elev, moist } = f;
  const step = 22;
  ctx.lineJoin = "round";
  for (let gy = step; gy < h - step; gy += step) {
    for (let gx = step; gx < w - step; gx += step) {
      const x = gx + (rand() - 0.5) * step * 0.8;
      const y = gy + (rand() - 0.5) * step * 0.8;
      const i = Math.floor(y) * w + Math.floor(x);
      const e = elev[i];
      if (e > 0.5 && rand() < 0.85) {
        const s = 9 + (e - 0.5) * 22 + rand() * 4;
        ctx.beginPath();
        ctx.moveTo(x - s, y + s * 0.55);
        ctx.lineTo(x, y - s * 0.75);
        ctx.lineTo(x + s, y + s * 0.55);
        ctx.fillStyle = "rgba(240, 232, 212, 0.55)";
        ctx.fill();
        // Versant à l'ombre.
        ctx.beginPath();
        ctx.moveTo(x, y - s * 0.75);
        ctx.lineTo(x + s, y + s * 0.55);
        ctx.lineTo(x + s * 0.15, y + s * 0.55);
        ctx.fillStyle = "rgba(58, 47, 34, 0.28)";
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x - s, y + s * 0.55);
        ctx.lineTo(x, y - s * 0.75);
        ctx.lineTo(x + s, y + s * 0.55);
        ctx.strokeStyle = "rgba(58, 47, 34, 0.75)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      } else if (e > 0.04 && e < 0.45 && moist[i] > 0.66 && rand() < 0.7) {
        for (let t = 0; t < 3; t++) {
          const tx = x + (rand() - 0.5) * 12;
          const ty = y + (rand() - 0.5) * 10;
          const r = 3.2 + rand() * 1.6;
          ctx.beginPath();
          ctx.arc(tx, ty, r, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(55, 78, 40, 0.75)";
          ctx.fill();
          ctx.strokeStyle = "rgba(40, 34, 24, 0.55)";
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }
      }
    }
  }
}

function drawFrame(ctx: CanvasRenderingContext2D, W: number, H: number): void {
  // Vignettage léger, puis double filet.
  const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(1, "rgba(60,45,25,0.35)");
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(58, 47, 34, 0.9)";
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  ctx.lineWidth = 1;
  ctx.strokeRect(22, 22, W - 44, H - 44);
}

/** La carte en fichier : WebP si le navigateur sait l'écrire, sinon JPEG. */
export async function mapToFile(canvas: HTMLCanvasElement): Promise<File> {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.9));
  if (blob && blob.type === "image/webp") return new File([blob], "carte.webp", { type: "image/webp" });
  const jpeg = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.9));
  if (!jpeg) throw new Error("export impossible");
  return new File([jpeg], "carte.jpg", { type: "image/jpeg" });
}
