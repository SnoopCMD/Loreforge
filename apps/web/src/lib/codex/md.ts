// Markdown léger de l'atelier (analyses, synthèses, partenaire d'écriture) :
// paragraphes, listes, intertitres, gras, italique. Le texte est échappé.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s: string) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");

export function mdHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((block) => {
      const lines = block.split("\n");
      if (lines.every((l) => /^\s*[-*] /.test(l))) {
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*] /, ""))}</li>`).join("")}</ul>`;
      }
      if (lines.every((l) => /^\s*\d+[.)] /.test(l))) {
        return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)] /, ""))}</li>`).join("")}</ol>`;
      }
      const h = /^(#{1,4}) (.*)$/.exec(block);
      if (h && lines.length === 1) return `<h4>${inline(h[2])}</h4>`;
      return `<p>${lines.map(inline).join("<br>")}</p>`;
    })
    .join("");
}
