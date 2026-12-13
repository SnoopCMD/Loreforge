// Texte du narrateur : marqueurs lore retirés, Markdown inline minimal.

// Marqueurs lore du serveur (DC1 terme DC2 type DC2 visible DC3) : on garde
// le texte visible. L'écran de scène relie les noms par le codex, pas par eux.
const LORE = /\u0011[^\u0011\u0012\u0013]*\u0012[^\u0011\u0012\u0013]*\u0012([^\u0011\u0012\u0013]*)\u0013/g;
const CTRL = /[\u0011\u0012\u0013]/g;

export function cleanNarration(text: string): string {
  return text.replace(LORE, "$1").replace(CTRL, "");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Paragraphes HTML (texte échappé ; **gras** et *italique* seulement). */
export function narrationHtml(text: string): string {
  return cleanNarration(text)
    .trim()
    .split(/\n{2,}/)
    .map((p) =>
      esc(p.trim())
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
        .replace(/\n/g, "<br>"),
    )
    .filter(Boolean)
    .map((p) => `<p>${p}</p>`)
    .join("");
}

/**
 * Retire les options en puces que le serveur ajoute pour l'ancien front
 * (« - option », éventuellement par groupe « Nom : »), en fin de texte.
 */
export function stripTrailingOptions(text: string): string {
  const lines = text.trimEnd().split("\n");
  let end = lines.length;
  while (end > 0) {
    const line = lines[end - 1].trim();
    if (line === "" || line.startsWith("- ") || /^[^.!?]{1,40} :$/.test(line)) end--;
    else break;
  }
  return lines.slice(0, end).join("\n");
}
