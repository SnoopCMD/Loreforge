// Édition visuelle du texte de la bible (R5) : le markdown reste le format
// stocké, mais l'auteur ne le voit plus. Le texte est découpé en blocs rendus
// en HTML dans une zone éditable ; à l'enregistrement, un bloc que l'auteur
// n'a pas touché ressort mot pour mot, caractère pour caractère, et seuls les
// blocs modifiés sont réécrits en markdown.

import { inline } from "./md";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface Block {
  md: string;
  html: string;
  /** Ce qui séparait ce bloc du suivant dans le texte d'origine (« \n » ou « \n\n »…). */
  sep?: string;
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const isBlank = (l: string) => !l.trim();
const startsBlock = (l: string) =>
  /^(#{1,6})\s/.test(l) || LIST_RE.test(l) || /^\s*>/.test(l) || /^\s*\|/.test(l) || /^\s*```/.test(l) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l);

interface Item {
  text: string;
  children: { ordered: boolean; items: Item[] } | null;
}

/** Liste markdown (imbrication par l'indentation) → arbre d'éléments. */
function parseList(lines: string[]): { ordered: boolean; items: Item[] } {
  const root = { ordered: /\d/.test(LIST_RE.exec(lines[0])?.[2] ?? ""), items: [] as Item[] };
  const stack: Array<{ indent: number; list: { ordered: boolean; items: Item[] }; last: Item | null }> = [];
  for (const line of lines) {
    const m = LIST_RE.exec(line);
    if (!m) {
      // Ligne de continuation : rejoint l'élément en cours.
      const top = stack[stack.length - 1];
      if (top?.last) top.last.text += ` ${line.trim()}`;
      continue;
    }
    const indent = m[1].replace(/\t/g, "    ").length;
    if (!stack.length) stack.push({ indent, list: root, last: null });
    while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
    let top = stack[stack.length - 1];
    if (indent > top.indent && top.last) {
      top.last.children ??= { ordered: /\d/.test(m[2]), items: [] };
      top = { indent, list: top.last.children, last: null };
      stack.push(top);
    }
    const item: Item = { text: m[3], children: null };
    top.list.items.push(item);
    top.last = item;
  }
  return root;
}

function listHtml(list: { ordered: boolean; items: Item[] }): string {
  const tag = list.ordered ? "ol" : "ul";
  return `<${tag}>${list.items.map((it) => `<li>${inline(it.text)}${it.children ? listHtml(it.children) : ""}</li>`).join("")}</${tag}>`;
}

function tableHtml(lines: string[]): string {
  const rows = lines
    .map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()))
    .filter((cells) => !cells.every((c) => /^:?-{2,}:?$/.test(c)));
  const [head = [], ...body] = rows;
  const cell = (tag: string, c: string) => `<${tag} contenteditable="true">${inline(c)}</${tag}>`;
  return `<table><thead><tr>${head.map((c) => cell("th", c)).join("")}</tr></thead><tbody>${body
    .map((r) => `<tr>${r.map((c) => cell("td", c)).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

/** Découpe un texte markdown en blocs, chacun avec son texte d'origine exact. */
export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;
  let prevEnd = -1;
  while (i < lines.length) {
    const l = lines[i];
    if (isBlank(l)) {
      i++;
      continue;
    }
    const start = i;
    if (out.length) out[out.length - 1].sep = "\n".repeat(start - prevEnd + 1);

    const take = () => {
      prevEnd = i;
      return lines.slice(start, i).join("\n");
    };
    if (/^\s*```/.test(l)) {
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) i++;
      i = Math.min(i + 1, lines.length);
      const md = take();
      const code = md.split("\n").slice(1, /^\s*```/.test(lines[i - 1]) && i - 1 > start ? -1 : undefined).join("\n");
      out.push({ md, html: `<pre contenteditable="false">${esc(code)}</pre>` });
      continue;
    }
    const h = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (h) {
      i++;
      out.push({ md: take(), html: `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>` });
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) {
      i++;
      out.push({ md: take(), html: "<hr>" });
      continue;
    }
    if (/^\s*>/.test(l)) {
      while (i < lines.length && /^\s*>/.test(lines[i])) i++;
      const inner = lines.slice(start, i).map((x) => x.replace(/^\s*>\s?/, "")).join("\n");
      out.push({ md: take(), html: `<blockquote>${parseBlocks(inner).map((b) => b.html).join("")}</blockquote>` });
      continue;
    }
    if (/^\s*\|/.test(l)) {
      while (i < lines.length && /^\s*\|/.test(lines[i])) i++;
      out.push({ md: take(), html: `<div class="rt-table" contenteditable="false">${tableHtml(lines.slice(start, i))}</div>` });
      continue;
    }
    if (LIST_RE.test(l)) {
      while (i < lines.length && (LIST_RE.test(lines[i]) || (!isBlank(lines[i]) && /^\s{2,}/.test(lines[i])))) i++;
      out.push({ md: take(), html: listHtml(parseList(lines.slice(start, i))) });
      continue;
    }
    i++;
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines[i])) i++;
    out.push({ md: take(), html: `<p>${lines.slice(start, i).map(inline).join("<br>")}</p>` });
  }
  return out;
}

/** HTML de la zone d'édition ; chaque bloc porte son numéro pour être reconnu intact. */
export function toEditorHtml(text: string): { html: string; blocks: Block[] } {
  const blocks = parseBlocks(text);
  const html = blocks.map((b, n) => b.html.replace(/^<([a-z0-9]+)/, `<$1 data-b="${n}"`)).join("");
  return { html, blocks };
}

// ── Retour au markdown ──

const BLOCK_TAGS = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "BLOCKQUOTE", "PRE", "HR", "TABLE"]);

/** Contenu en ligne → markdown (gras, italique, code, retours à la ligne). */
function inlineMd(node: Node): string {
  let out = "";
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      out += (child.textContent ?? "").replace(/ /g, " ").replace(/​/g, "");
      continue;
    }
    if (!(child instanceof HTMLElement)) continue;
    const tag = child.tagName;
    if (tag === "BR") {
      out += "\n";
    } else if (tag === "UL" || tag === "OL") {
      // Sous-liste : traitée par listMd.
    } else if (tag === "A") {
      // Lien interne : seul format de lien conservé ; un lien collé d'ailleurs garde son texte.
      const ref = child.dataset.ref ?? (child.getAttribute("href")?.startsWith("#bible:") ? child.getAttribute("href")!.slice(7) : "");
      const inner = inlineMd(child);
      out += ref && inner.trim() ? `[${inner}](#bible:${ref})` : inner;
    } else if (BLOCK_TAGS.has(tag)) {
      const inner = inlineMd(child);
      out += (out && !out.endsWith("\n") ? "\n" : "") + inner;
    } else {
      const inner = inlineMd(child);
      const wrap = tag === "STRONG" || tag === "B" ? "**" : tag === "EM" || tag === "I" ? "*" : tag === "CODE" ? "`" : "";
      const weight = child.style?.fontWeight;
      const mark = wrap || (weight === "bold" || Number(weight) >= 600 ? "**" : child.style?.fontStyle === "italic" ? "*" : "");
      if (!mark || !inner.trim()) {
        out += inner;
      } else {
        // Les espaces restent hors des marques : « **mot** », pas « ** mot** ».
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
        out += `${m[1]}${mark}${m[2]}${mark}${m[3]}`;
      }
    }
  }
  return out.replace(/\*\*\*\*/g, "").replace(/(?<!\*)\*\*(?!\*)/g, "**");
}

const oneLine = (s: string) => s.replace(/\s*\n\s*/g, " ").trim();

function listMd(list: HTMLElement, indent = ""): string {
  const ordered = list.tagName === "OL";
  const lines: string[] = [];
  let n = 1;
  for (const li of Array.from(list.children)) {
    if (li.tagName === "UL" || li.tagName === "OL") {
      lines.push(listMd(li as HTMLElement, indent + "  "));
      continue;
    }
    const text = oneLine(inlineMd(li));
    lines.push(`${indent}${ordered ? `${n++}.` : "-"} ${text}`);
    for (const sub of Array.from(li.children)) {
      if (sub.tagName === "UL" || sub.tagName === "OL") lines.push(listMd(sub as HTMLElement, indent + "  "));
    }
  }
  return lines.filter((l) => l.trim()).join("\n");
}

function tableMd(table: HTMLTableElement): string {
  const rows = Array.from(table.rows).map((r) =>
    Array.from(r.cells).map((c) => oneLine(inlineMd(c)).replace(/\|/g, "/") || " "),
  );
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (cells: string[]) => `| ${[...cells, ...Array(width - cells.length).fill(" ")].join(" | ")} |`;
  return [line(rows[0]), line(Array(width).fill("---")), ...rows.slice(1).map(line)].join("\n");
}

function blockMd(el: HTMLElement, originals: Block[]): string {
  const tag = el.tagName;
  if (/^H[1-6]$/.test(tag)) {
    const text = oneLine(inlineMd(el));
    return text ? `${"#".repeat(Number(tag[1]))} ${text}` : "";
  }
  if (tag === "UL" || tag === "OL") return listMd(el);
  if (tag === "BLOCKQUOTE") {
    const inner = childrenMd(el, originals);
    return inner ? inner.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n") : "";
  }
  if (tag === "PRE") return `\`\`\`\n${el.textContent ?? ""}\n\`\`\``;
  if (tag === "HR") return "---";
  if (tag === "TABLE") return tableMd(el as HTMLTableElement);
  const table = el.querySelector("table");
  if (table && el.classList.contains("rt-table")) return tableMd(table);
  // Paragraphe (ou div du navigateur) : s'il contient des blocs, on descend.
  if (Array.from(el.children).some((c) => BLOCK_TAGS.has(c.tagName))) return childrenMd(el, originals);
  return inlineMd(el)
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

function childrenMd(root: HTMLElement, originals: Block[]): string {
  const parts: Array<{ md: string; n?: number }> = [];
  let loose = "";
  const flush = () => {
    const t = loose.replace(/^\n+|\n+$/g, "").trim();
    if (t) parts.push({ md: t });
    loose = "";
  };
  for (const node of Array.from(root.childNodes)) {
    if (node instanceof HTMLElement && BLOCK_TAGS.has(node.tagName)) {
      flush();
      const n = node.dataset.b;
      const original = n !== undefined ? originals[Number(n)] : undefined;
      // Bloc intact : le texte d'origine, tel quel.
      const intact = !!original && node.outerHTML === originalHtml.get(original);
      const md = intact ? original.md : blockMd(node, originals);
      if (md.trim()) parts.push({ md, n: intact ? Number(n) : undefined });
    } else if (node instanceof HTMLElement && node.tagName === "BR") {
      flush();
    } else {
      const holder = document.createElement("span");
      holder.appendChild(node.cloneNode(true));
      loose += inlineMd(holder);
    }
  }
  flush();
  // Deux blocs intacts qui se suivaient gardent leur séparation d'origine.
  return parts
    .map((p, k) => {
      const prev = parts[k - 1];
      if (!prev) return p.md;
      const sep =
        prev.n !== undefined && p.n === prev.n + 1 ? (originals[prev.n].sep ?? "\n\n") : "\n\n";
      return sep + p.md;
    })
    .join("");
}

/** HTML de chaque bloc tel que le navigateur l'a posé, pour reconnaître les blocs intacts. */
const originalHtml = new WeakMap<Block, string>();

/** À appeler juste après avoir posé le HTML dans la zone d'édition. */
export function rememberBlocks(root: HTMLElement, blocks: Block[]): void {
  for (const el of Array.from(root.children)) {
    const n = (el as HTMLElement).dataset.b;
    if (n !== undefined && blocks[Number(n)]) originalHtml.set(blocks[Number(n)], el.outerHTML);
  }
}

/** Zone d'édition → markdown. */
export function editorToMd(root: HTMLElement, blocks: Block[]): string {
  return childrenMd(root, blocks);
}

/** Texte collé : du markdown ou du texte brut devient des blocs propres. */
export function pastedHtml(text: string): string {
  return parseBlocks(text)
    .map((b) => b.html)
    .join("");
}
