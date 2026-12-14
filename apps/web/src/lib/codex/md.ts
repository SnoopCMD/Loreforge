// Markdown de l'atelier (analyses, synthèses, partenaire d'écriture, dossiers
// tirés de la bible) : titres, paragraphes, listes, citations, tableaux,
// séparateurs, gras, italique, code. Le texte est toujours échappé.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function refTitle(ref: string): string {
  try {
    return `Aller à : ${ref.split("/").map(decodeURIComponent).join(" › ")}`;
  } catch {
    return "Aller à la section";
  }
}

export function inline(s: string): string {
  return esc(s)
    // Lien interne de la bible : la cible voyage dans data-ref (pas de href, le routeur est en #).
    .replace(
      /\[([^\]\n]+)\]\(#bible:([^)\s"<>]+)\)/g,
      (_m, text: string, ref: string) => `<a class="xref" data-ref="${ref}" title="${esc(refTitle(ref)).replace(/"/g, "&quot;")}">${text}</a>`,
    )
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>");
}

export interface MdOptions {
  /** Niveau HTML du titre markdown « # » (les plus profonds suivent, plafonnés à h6). */
  baseLevel?: number;
  /** Ajoute un id aux titres, pour une table des matières. */
  idPrefix?: string;
}

/** Les titres d'un texte markdown, hors blocs de code. */
export function mdHeadings(text: string): Array<{ level: number; text: string }> {
  const out: Array<{ level: number; text: string }> = [];
  let fenced = false;
  for (const l of text.split("\n")) {
    if (/^\s*```/.test(l)) fenced = !fenced;
    const m = !fenced && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (m) out.push({ level: m[1].length, text: m[2].replace(/[*_`]/g, "").trim() });
  }
  return out;
}

export function mdHtml(text: string, opts: MdOptions = {}): string {
  const base = opts.baseLevel ?? 2;
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  let headingNo = 0;
  const isBlank = (l: string) => !l.trim();
  const special = (l: string) =>
    /^(#{1,6})\s/.test(l) || /^\s*([-*+]|\d+[.)])\s/.test(l) || /^\s*>/.test(l) || /^\s*\|/.test(l) || /^\s*```/.test(l) || /^\s*(-{3,}|\*{3,})\s*$/.test(l);

  while (i < lines.length) {
    const l = lines[i];
    if (isBlank(l)) {
      i++;
      continue;
    }
    // Bloc de code
    if (/^\s*```/.test(l)) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(buf.join("\n"))}</code></pre>`);
      continue;
    }
    // Titre
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (h) {
      const level = Math.min(6, base + h[1].length - 1);
      const id = opts.idPrefix ? ` id="${opts.idPrefix}-${headingNo++}"` : "";
      out.push(`<h${level}${id}>${inline(h[2])}</h${level}>`);
      i++;
      continue;
    }
    // Séparateur
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) {
      out.push("<hr>");
      i++;
      continue;
    }
    // Citation (les lignes consécutives en « > »)
    if (/^\s*>/.test(l)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<blockquote>${mdHtml(buf.join("\n"), { baseLevel: base + 2 })}</blockquote>`);
      continue;
    }
    // Tableau
    if (/^\s*\|/.test(l)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i++].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
      }
      const [head, ...body] = rows;
      out.push(
        `<div class="md-table"><table><thead><tr>${(head ?? []).map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body
          .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table></div>`,
      );
      continue;
    }
    // Liste (puces ou numéros ; les lignes de continuation indentées suivent)
    const li = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (li) {
      const ordered = /\d/.test(li[1]);
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (m) {
          items.push(m[2]);
          i++;
        } else if (!isBlank(lines[i]) && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1] += ` ${lines[i++].trim()}`;
        } else break;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map((t) => `<li>${inline(t)}</li>`).join("")}</${tag}>`);
      continue;
    }
    // Paragraphe : jusqu'à une ligne vide ou un bloc d'un autre genre
    const buf: string[] = [];
    while (i < lines.length && !isBlank(lines[i]) && (buf.length === 0 || !special(lines[i]))) buf.push(lines[i++]);
    out.push(`<p>${buf.map(inline).join("<br>")}</p>`);
  }
  return out.join("");
}
