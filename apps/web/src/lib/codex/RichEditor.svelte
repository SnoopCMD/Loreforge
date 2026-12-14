<script lang="ts">
  import { onMount, untrack } from "svelte";
  import Icon from "../ui/Icon.svelte";
  import { editorToMd, pastedHtml, rememberBlocks, toEditorHtml } from "./richtext";

  // Éditeur visuel : intertitres, gras, italique, listes, citations, tableaux.
  // Le markdown reste le format enregistré, l'auteur ne le voit jamais. Pour
  // repartir d'un autre texte, le parent recrée le composant ({#key}).
  let {
    value,
    onchange,
    placeholder = "Écrivez ici…",
    label = "Texte",
    autofocus = false,
  }: {
    value: string;
    onchange: (md: string) => void;
    placeholder?: string;
    label?: string;
    autofocus?: boolean;
  } = $props();

  let root: HTMLDivElement;
  let blocks: ReturnType<typeof toEditorHtml>["blocks"] = [];
  let last = untrack(() => value);
  let style = $state<string>("p");
  let bold = $state(false);
  let italic = $state(false);
  let empty = $state(untrack(() => !value.trim()));

  onMount(() => {
    const doc = toEditorHtml(value);
    blocks = doc.blocks;
    root.innerHTML = doc.html || "<p><br></p>";
    rememberBlocks(root, blocks);
    document.execCommand("defaultParagraphSeparator", false, "p");
    if (autofocus) root.focus();
    const onSel = () => refreshState();
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  });

  let frame = 0;
  function emit() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const md = editorToMd(root, blocks);
      empty = !root.textContent?.trim() && !root.querySelector("hr, table, li");
      if (md !== last) {
        last = md;
        onchange(md);
      }
    });
  }

  /** Bloc (enfant direct de la zone) qui contient la sélection. */
  function currentBlock(): HTMLElement | null {
    const sel = document.getSelection();
    let node: Node | null = sel?.anchorNode ?? null;
    if (!node || !root.contains(node)) return null;
    let found: HTMLElement | null = null;
    while (node && node !== root) {
      if (node instanceof HTMLElement && /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|PRE)$/.test(node.tagName)) {
        found ??= node;
        if (node.tagName === "LI" || node.tagName === "BLOCKQUOTE") found = node;
      }
      node = node.parentNode;
    }
    return found;
  }

  function refreshState() {
    if (!root || !root.contains(document.getSelection()?.anchorNode ?? null)) return;
    const block = currentBlock();
    const tag = block?.tagName ?? "P";
    style = tag === "LI" ? (block?.parentElement?.tagName === "OL" ? "ol" : "ul") : tag.toLowerCase();
    bold = document.queryCommandState("bold");
    // Une citation est en italique par son style : seul un italique posé compte.
    italic = tag === "BLOCKQUOTE" ? !!document.getSelection()?.anchorNode?.parentElement?.closest("blockquote em, blockquote i") : document.queryCommandState("italic");
  }

  function exec(cmd: string, arg?: string) {
    root.focus();
    document.execCommand(cmd, false, arg);
    refreshState();
    emit();
  }

  function setStyle(next: string) {
    if (next === "ul" || next === "ol") {
      if (style !== next) exec(next === "ul" ? "insertUnorderedList" : "insertOrderedList");
      return;
    }
    // Sortir d'une liste d'abord, puis poser le style de paragraphe.
    if (style === "ul") exec("insertUnorderedList");
    else if (style === "ol") exec("insertOrderedList");
    exec("formatBlock", `<${next}>`);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Tab" && (style === "ul" || style === "ol")) {
      e.preventDefault();
      exec(e.shiftKey ? "outdent" : "indent");
    }
  }

  function onpaste(e: ClipboardEvent) {
    const text = e.clipboardData?.getData("text/plain");
    if (text === undefined) return;
    e.preventDefault();
    // Du texte sur plusieurs lignes (ou du markdown) devient des blocs propres.
    if (/\n/.test(text.trim())) document.execCommand("insertHTML", false, pastedHtml(text));
    else document.execCommand("insertText", false, text);
    emit();
  }

  /**
   * Raccourcis de frappe en début de paragraphe : « - » ou « 1. » suivi d'une
   * espace lance une liste, « ### » un intertitre, « > » une citation.
   */
  const SHORTCUTS: Array<[RegExp, string]> = [
    [/^[-*•]\s/, "ul"],
    [/^1[.)]\s/, "ol"],
    [/^####\s/, "h4"],
    [/^###\s/, "h3"],
    [/^>\s/, "blockquote"],
  ];
  /** Position du curseur dans `el`, en caractères de texte. */
  function caretOffset(el: HTMLElement): number {
    const sel = document.getSelection();
    if (!sel?.rangeCount || !el.contains(sel.anchorNode)) return el.textContent?.length ?? 0;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.setEnd(sel.anchorNode!, sel.anchorOffset);
    return r.toString().length;
  }

  function placeCaret(el: HTMLElement, offset: number) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let left = offset;
    let node = walker.nextNode() as Text | null;
    const r = document.createRange();
    while (node) {
      if (left <= node.data.length) {
        r.setStart(node, left);
        break;
      }
      left -= node.data.length;
      node = walker.nextNode() as Text | null;
    }
    if (!node) {
      r.selectNodeContents(el);
      r.collapse(false);
    }
    r.collapse(true);
    const sel = document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(r);
  }

  /**
   * Du texte tapé directement dans la zone (zone vide, par exemple) n'a pas de
   * paragraphe autour : on l'en dote, curseur compris.
   */
  function wrapLoose(): HTMLElement | null {
    const sel = document.getSelection();
    const anchor = sel?.anchorNode;
    if (!anchor || (anchor !== root && anchor.parentNode !== root)) return null;
    const start = anchor === root ? root.childNodes[sel!.anchorOffset - 1] ?? root.firstChild : anchor;
    if (!start || (start instanceof HTMLElement && !/^(SPAN|B|STRONG|I|EM|CODE|BR)$/.test(start.tagName))) return null;
    // La suite de nœuds en ligne autour du curseur.
    const isInline = (n: Node | null) =>
      !!n && (n.nodeType === Node.TEXT_NODE || (n instanceof HTMLElement && /^(SPAN|B|STRONG|I|EM|CODE)$/.test(n.tagName)));
    let first: Node = start;
    while (isInline(first.previousSibling)) first = first.previousSibling!;
    const p = document.createElement("p");
    root.insertBefore(p, first);
    const offset = (() => {
      const r = document.createRange();
      r.setStartBefore(first);
      r.setEnd(sel!.anchorNode!, sel!.anchorOffset);
      return r.toString().length;
    })();
    let n: Node | null = first;
    while (isInline(n)) {
      const next: Node | null = n!.nextSibling;
      p.appendChild(n!);
      n = next;
    }
    placeCaret(p, offset);
    return p;
  }

  function shortcut(): boolean {
    let block = currentBlock() ?? wrapLoose();
    if (!block || block.tagName !== "P" || block.parentElement !== root) return false;
    const text = (block.textContent ?? "").replace(/\u00a0/g, " ");
    const hit = SHORTCUTS.find(([re]) => re.test(text));
    if (!hit) return false;
    const marker = hit[0].exec(text)![0].length;
    const offset = Math.max(0, caretOffset(block) - marker);
    // Retire le marqueur en tête du texte.
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let left = marker;
    let node = walker.nextNode() as Text | null;
    while (node && left > 0) {
      const cut = Math.min(left, node.data.length);
      node.deleteData(0, cut);
      left -= cut;
      node = walker.nextNode() as Text | null;
    }
    // Nouveau bloc, construit à la main : le contenu garde son ordre et sa mise en forme.
    const kind = hit[1];
    const holder = document.createElement(kind === "ul" || kind === "ol" ? "li" : kind === "blockquote" ? "p" : kind);
    while (block.firstChild) holder.appendChild(block.firstChild);
    if (!holder.textContent) holder.innerHTML = "<br>";
    let replacement: HTMLElement;
    if (kind === "ul" || kind === "ol") {
      const prev = block.previousElementSibling;
      if (prev && prev.tagName === kind.toUpperCase()) {
        prev.appendChild(holder);
        block.remove();
        placeCaret(holder, offset);
        refreshState();
        return true;
      }
      replacement = document.createElement(kind);
      replacement.appendChild(holder);
    } else if (kind === "blockquote") {
      replacement = document.createElement("blockquote");
      replacement.appendChild(holder);
    } else {
      replacement = holder;
    }
    block.replaceWith(replacement);
    placeCaret(holder, offset);
    refreshState();
    return true;
  }

  function oninput(e: Event) {
    const ev = e as InputEvent;
    if (ev.inputType === "insertText" && ev.data?.includes(" ")) shortcut();
    emit();
  }
</script>

<div class="rich">
  <div class="tools" role="toolbar" aria-label="Mise en forme">
    <select
      aria-label="Style du paragraphe"
      value={["p", "h3", "h4", "blockquote", "ul", "ol"].includes(style) ? style : /^h[1-6]$/.test(style) ? style : "p"}
      onmousedown={() => refreshState()}
      onchange={(e) => setStyle((e.currentTarget as HTMLSelectElement).value)}
    >
      <option value="p">Paragraphe</option>
      <option value="h3">Intertitre</option>
      <option value="h4">Sous-titre</option>
      <option value="blockquote">Citation</option>
      <option value="ul">Liste à puces</option>
      <option value="ol">Liste numérotée</option>
      {#if /^h[1256]$/.test(style)}<option value={style}>Titre</option>{/if}
    </select>
    <span class="sep" aria-hidden="true"></span>
    <button type="button" class:on={bold} aria-pressed={bold} title="Gras (Ctrl+B)" aria-label="Gras" onmousedown={(e) => e.preventDefault()} onclick={() => exec("bold")}><b>G</b></button>
    <button type="button" class:on={italic} aria-pressed={italic} title="Italique (Ctrl+I)" aria-label="Italique" onmousedown={(e) => e.preventDefault()} onclick={() => exec("italic")}><i>I</i></button>
    <span class="sep" aria-hidden="true"></span>
    <button type="button" class:on={style === "ul"} title="Liste à puces" aria-label="Liste à puces" onmousedown={(e) => e.preventDefault()} onclick={() => setStyle(style === "ul" ? "p" : "ul")}>
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /></svg>
    </button>
    <button type="button" class:on={style === "ol"} title="Liste numérotée" aria-label="Liste numérotée" onmousedown={(e) => e.preventDefault()} onclick={() => setStyle(style === "ol" ? "p" : "ol")}>
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M10 6h10M10 12h10M10 18h10M4 5l1.5-1v5M3.5 14.5c.4-.6 1-1 1.6-1 .8 0 1.4.5 1.4 1.2 0 1.1-3 2.2-3 3.3h3" /></svg>
    </button>
    <button type="button" class:on={style === "blockquote"} title="Citation" aria-label="Citation" onmousedown={(e) => e.preventDefault()} onclick={() => setStyle(style === "blockquote" ? "p" : "blockquote")}>
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path d="M5 6v12M9 8h10M9 12h10M9 16h6" /></svg>
    </button>
    <span class="hint">« - », « 1. », « ### » en début de ligne ; Tab pour décaler une puce</span>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={root}
    class="area md"
    class:empty
    contenteditable="true"
    role="textbox"
    tabindex="0"
    aria-multiline="true"
    aria-label={label}
    data-placeholder={placeholder}
    spellcheck="true"
    {oninput}
    {onkeydown}
    {onpaste}
    onkeyup={refreshState}
    onmouseup={refreshState}
  ></div>
</div>

<style>
  .rich {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg);
    background: var(--lf-surface);
  }
  .tools {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-lg) var(--lf-radius-lg) 0 0;
    background: var(--lf-surface);
  }
  .tools select {
    padding: 5px 8px;
    border: 1px solid var(--lf-border);
    border-radius: 8px;
    background: var(--lf-surface);
    font: inherit;
    font-size: var(--lf-text-sm);
  }
  .tools button {
    display: grid;
    place-items: center;
    min-width: 30px;
    height: 30px;
    padding: 0 6px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--lf-text);
    font: inherit;
    font-size: 15px;
    cursor: pointer;
  }
  .tools button:hover {
    background: var(--lf-bg);
  }
  .tools button.on {
    background: color-mix(in srgb, var(--lf-accent) 14%, transparent);
    color: var(--lf-accent);
  }
  .tools svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .sep {
    width: 1px;
    height: 20px;
    margin: 0 4px;
    background: var(--lf-border);
  }
  .hint {
    margin-left: auto;
    color: var(--lf-text-dim);
    font-size: 12px;
  }
  @media (max-width: 760px) {
    .hint {
      display: none;
    }
  }
  .area {
    position: relative;
    flex: 1;
    min-height: 240px;
    padding: var(--lf-space-4) var(--lf-space-5, 24px);
    outline: none;
    font-family: var(--lf-font-serif, Georgia, serif);
    font-size: 1.02rem;
    line-height: 1.65;
    overflow-wrap: anywhere;
  }
  .area.empty::before {
    content: attr(data-placeholder);
    position: absolute;
    color: var(--lf-text-dim);
    pointer-events: none;
  }
  .area :global(h1),
  .area :global(h2),
  .area :global(h3) {
    margin: 1.4em 0 0.4em;
    font-family: var(--lf-font-display);
    font-size: 1.35rem;
    line-height: 1.25;
  }
  .area :global(h4),
  .area :global(h5),
  .area :global(h6) {
    margin: 1.2em 0 0.3em;
    font-family: var(--lf-font-display);
    font-size: 1.08rem;
    color: var(--lf-text-dim);
  }
  .area > :global(:first-child) {
    margin-top: 0;
  }
  .area :global(p) {
    margin: 0 0 0.8em;
  }
  .area :global(ul),
  .area :global(ol) {
    margin: 0 0 0.8em;
    padding-left: 1.4em;
  }
  .area :global(blockquote) {
    margin: 0 0 0.8em;
    padding: 0.2em 0 0.2em 1em;
    border-left: 3px solid var(--lf-accent);
    color: var(--lf-text-dim);
    font-style: italic;
  }
  .area :global(blockquote p) {
    margin: 0.2em 0;
  }
  .area :global(hr) {
    margin: 1.4em 0;
    border: 0;
    border-top: 1px solid var(--lf-border);
  }
  .area :global(pre) {
    padding: 10px 12px;
    border-radius: 8px;
    background: var(--lf-bg);
    font-size: 0.85rem;
    white-space: pre-wrap;
  }
  .area :global(.rt-table) {
    margin: 0 0 0.8em;
    overflow-x: auto;
  }
  .area :global(table) {
    border-collapse: collapse;
    font-family: var(--lf-font-sans, system-ui);
    font-size: 0.9rem;
  }
  .area :global(th),
  .area :global(td) {
    padding: 6px 10px;
    border: 1px solid var(--lf-border);
    vertical-align: top;
    text-align: left;
    outline: none;
  }
  .area :global(th) {
    background: var(--lf-bg);
  }
  .area :global(td:focus),
  .area :global(th:focus) {
    box-shadow: inset 0 0 0 2px var(--lf-accent);
  }
</style>
