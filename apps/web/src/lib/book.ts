// Livre d'une partie : rendu des chapitres et exports (Markdown, impression).
import { narrationHtml } from "./play/text";

export interface BookChapter {
  title: string;
  text_md: string | null;
}

/** Texte de chapitre en HTML : paragraphes, et « * * * » en séparateur de scène. */
export function chapterHtml(md: string): string {
  return md
    .trim()
    .split(/\n{2,}/)
    .map((p) => (/^\s*((\*\s*){3,}|-{3,}|⁂)\s*$/.test(p) ? `<p class="sep">⁂</p>` : narrationHtml(p)))
    .join("");
}

/** Le livre entier en Markdown (chapitres écrits seulement). */
export function bookMarkdown(
  title: string,
  chapters: BookChapter[],
  subtitle?: string | null,
  /** Chapitres des tomes précédents : une suite numérote à leur suite. */
  offset = 0,
): string {
  const parts = [`# ${title}`];
  if (subtitle) parts.push(`*${subtitle}*`);
  chapters.forEach((c, i) => {
    if (!c.text_md) return;
    parts.push(`## Chapitre ${offset + i + 1} — ${c.title}`, c.text_md.trim());
  });
  return parts.join("\n\n") + "\n";
}

/** Nom de fichier sûr, sans accents ni ponctuation. */
export function fileSlug(text: string): string {
  return (
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "livre"
  );
}

export function downloadText(filename: string, text: string, type = "text/markdown;charset=utf-8"): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Partage natif (mobile) si possible, sinon copie du lien. Rend ce qui s'est passé. */
export async function shareLink(url: string, title: string): Promise<"shared" | "copied" | "failed"> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "failed";
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "failed";
  }
}
