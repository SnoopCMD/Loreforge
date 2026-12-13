// Thème d'univers (SPEC §11) : la palette d'une session (8 couleurs issues
// des tableaux d'ambiance, voir apps/api/src/bibles/palette.ts) devient les
// couleurs de base du design system, posées sur un conteneur
// `[data-theme-scope]`. Les tokens dérivés sont calculés ici, en tenant compte
// du fond : un univers peut être clair (papier) ou sombre (nuit, cosmos).

/** Clés d'une palette, telles que l'API les sert (palette.colors). */
export const PALETTE_KEYS = [
  "void",
  "nebula",
  "arcane",
  "spirit",
  "ember",
  "parchment",
  "parchment_dim",
  "line",
] as const;

export type PaletteKey = (typeof PALETTE_KEYS)[number];

export interface Palette {
  name?: string;
  colors: Partial<Record<PaletteKey, string>>;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

type Rgb = [number, number, number];

function rgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hex([r, g, b]: Rgb): string {
  return "#" + [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
}

/** Mélange linéaire de deux couleurs (t = part de `b`). */
export function mix(a: string, b: string, t: number): string {
  const ca = rgb(a);
  const cb = rgb(b);
  return hex([0, 1, 2].map((i) => ca[i] + (cb[i] - ca[i]) * t) as Rgb);
}

function alpha(color: string, a: number): string {
  const [r, g, b] = rgb(color);
  return `rgb(${r} ${g} ${b} / ${a})`;
}

/** Luminance relative WCAG (0 = noir, 1 = blanc). */
export function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export interface BaseColors {
  bg: string;
  surface: string;
  accent: string;
  live: string;
  danger: string;
  text: string;
  textDim: string;
  border: string;
}

/** Tous les tokens couleur du design system, à partir des 8 de base. */
export function deriveTokens(c: BaseColors): Record<string, string> {
  const dark = luminance(c.bg) < 0.3;
  const shadowInk = dark ? "#000000" : mix(c.text, c.bg, 0.2);
  return {
    "--lf-bg": c.bg,
    "--lf-surface": c.surface,
    "--lf-accent": c.accent,
    "--lf-live": c.live,
    "--lf-danger": c.danger,
    "--lf-text": c.text,
    "--lf-text-dim": c.textDim,
    "--lf-border": c.border,
    "--lf-bg-deep": dark ? mix(c.bg, "#000000", 0.35) : mix(c.bg, c.text, 0.05),
    "--lf-surface-raised": dark ? mix(c.surface, c.text, 0.07) : mix(c.surface, "#ffffff", 0.45),
    "--lf-surface-sunken": dark ? mix(c.surface, "#000000", 0.3) : mix(c.surface, c.text, 0.05),
    "--lf-border-strong": mix(c.border, c.text, 0.3),
    "--lf-accent-strong": dark ? mix(c.accent, "#ffffff", 0.22) : mix(c.accent, "#000000", 0.16),
    "--lf-accent-soft": alpha(c.accent, dark ? 0.2 : 0.12),
    "--lf-live-soft": alpha(c.live, dark ? 0.2 : 0.12),
    "--lf-on-accent": luminance(c.accent) > 0.4 ? mix(c.text, "#000000", dark ? 0.6 : 0.2) : "#fffaf3",
    "--lf-text-faint": mix(c.textDim, c.bg, 0.35),
    "--lf-shadow-sm": `0 1px 2px ${alpha(shadowInk, 0.08)}`,
    "--lf-shadow": `0 1px 2px ${alpha(shadowInk, 0.06)}, 0 12px 32px -12px ${alpha(shadowInk, dark ? 0.6 : 0.24)}`,
    "--lf-shadow-lg": `0 2px 4px ${alpha(shadowInk, 0.06)}, 0 32px 64px -24px ${alpha(shadowInk, dark ? 0.7 : 0.36)}`,
    "--lf-scheme": dark ? "dark" : "light",
  };
}

/**
 * Variables CSS d'un thème d'univers. Tout ou rien, comme le front actuel :
 * une palette partielle mélangerait deux ambiances. Palette absente ou
 * invalide → objet vide (le thème principal s'applique).
 */
export function universeThemeVars(
  palette: Palette | null | undefined,
): Record<string, string> {
  const colors = palette?.colors;
  if (!colors) return {};
  for (const key of PALETTE_KEYS) {
    const value = colors[key];
    if (typeof value !== "string" || !HEX.test(value)) return {};
  }
  const c = colors as Record<PaletteKey, string>;
  return deriveTokens({
    bg: c.void.toLowerCase(),
    surface: c.nebula.toLowerCase(),
    accent: c.arcane.toLowerCase(),
    live: c.spirit.toLowerCase(),
    danger: c.ember.toLowerCase(),
    text: c.parchment.toLowerCase(),
    textDim: c.parchment_dim.toLowerCase(),
    border: c.line.toLowerCase(),
  });
}

/** Sérialise pour un attribut `style`. */
export function styleFromVars(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
}

/** Palettes de démonstration (vitrine, page d'accueil). */
export const DEMO_PALETTES: Palette[] = [
  {
    name: "Cosmique",
    colors: {
      void: "#12081f",
      nebula: "#22123b",
      arcane: "#8b5cf6",
      spirit: "#67e8f9",
      ember: "#f97316",
      parchment: "#f3ede4",
      parchment_dim: "#b8aecb",
      line: "#3d2763",
    },
  },
  {
    name: "Givre",
    colors: {
      void: "#e6ecef",
      nebula: "#f3f6f7",
      arcane: "#2f5d7c",
      spirit: "#3f8f8a",
      ember: "#b33a3a",
      parchment: "#14202a",
      parchment_dim: "#566673",
      line: "#c7d2d8",
    },
  },
  {
    name: "Braise",
    colors: {
      void: "#16110e",
      nebula: "#211915",
      arcane: "#e0773a",
      spirit: "#e8c47a",
      ember: "#d94a3d",
      parchment: "#efe6da",
      parchment_dim: "#a8998a",
      line: "#3a2d25",
    },
  },
];
