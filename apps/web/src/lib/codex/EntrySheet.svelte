<script lang="ts">
  import { untrack } from "svelte";
  import { fly, fade } from "svelte/transition";
  import {
    ApiError,
    createLink,
    deleteEntry,
    deleteLink,
    entryImageFromReference,
    generateEntryImage,
    removeEntryImage,
    updateEntry,
    uploadEntryImage,
    type CodexEntry,
    type CodexKind,
    type CodexKindSpec,
    type CodexLink,
    type MoodboardImage,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { portal } from "../ui/portal";
  import { KIND_LOOK } from "./kinds";

  // Fiche d'une entrée, en panneau latéral : tout s'édite ici, puis
  // « Enregistrer » envoie un seul PATCH. Les champs vides sont les zones
  // floues de la fiche — leur aide dit quoi y mettre.
  interface Props {
    bibleId: string;
    entry: CodexEntry;
    kinds: CodexKindSpec[];
    entries: CodexEntry[];
    links: CodexLink[];
    /** Images de référence rattachées à cette fiche (galerie, R5). */
    references?: MoodboardImage[];
    /** Champ à mettre en avant à l'ouverture (zones floues, R5). */
    focusField?: string | null;
    /** Ouvre le dossier (texte long tiré de la bible). */
    ondossier?: () => void;
    onsaved: (entry: CodexEntry) => void;
    ondeleted: (id: string) => void;
    onlinks: (links: CodexLink[]) => void;
    onselect: (id: string) => void;
    onclose: () => void;
  }

  let { bibleId, entry, kinds, entries, links, references = [], focusField = null, ondossier, onsaved, ondeleted, onlinks, onselect, onclose }: Props =
    $props();

  interface Draft {
    kind: CodexKind;
    name: string;
    aliases: string;
    summary: string;
    body_md: string;
    fields: Record<string, string>;
  }

  function toDraft(e: CodexEntry): Draft {
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(e.fields)) fields[k] = Array.isArray(v) ? v.join("\n") : v;
    return {
      kind: e.kind,
      name: e.name,
      aliases: e.aliases.join(", "),
      summary: e.summary,
      body_md: e.body_md,
      fields,
    };
  }

  // Valeurs de départ ; l'effet ci-dessous les recharge quand l'entrée change.
  let draft = $state<Draft>(untrack(() => toDraft(entry)));
  let baseline = $state(untrack(() => JSON.stringify(toDraft(entry))));
  let loadedId = $state(untrack(() => entry.id));
  // Changement d'entrée affichée : on recharge le brouillon.
  $effect(() => {
    if (entry.id !== loadedId) {
      draft = toDraft(entry);
      baseline = JSON.stringify(draft);
      loadedId = entry.id;
      confirmDelete = false;
      error = null;
    }
  });

  const dirty = $derived(JSON.stringify(draft) !== baseline);
  const spec = $derived(kinds.find((k) => k.kind === draft.kind)!);
  const look = $derived(KIND_LOOK[draft.kind]);

  let saving = $state(false);
  let error = $state<string | null>(null);
  let confirmDelete = $state(false);

  function payloadFields(): Record<string, string | string[]> {
    const out: Record<string, string | string[]> = {};
    for (const f of spec.fields) {
      const raw = (draft.fields[f.key] ?? "").trim();
      if (!raw) continue;
      out[f.key] = f.type === "list" ? raw.split("\n").map((s) => s.trim()).filter(Boolean) : raw;
    }
    return out;
  }

  async function run<T>(task: () => Promise<T>): Promise<T | undefined> {
    saving = true;
    error = null;
    try {
      return await task();
    } catch (err) {
      error = err instanceof ApiError ? err.message : "L'enregistrement a échoué.";
    } finally {
      saving = false;
    }
  }

  async function save(status?: "canon") {
    const saved = await run(() =>
      updateEntry(bibleId, entry.id, {
        kind: draft.kind,
        name: draft.name,
        aliases: draft.aliases.split(",").map((a) => a.trim()).filter(Boolean),
        summary: draft.summary,
        body_md: draft.body_md,
        fields: payloadFields(),
        ...(status ? { status } : {}),
      }),
    );
    if (saved) {
      draft = toDraft(saved);
      baseline = JSON.stringify(draft);
      onsaved(saved);
    }
  }

  async function remove() {
    const ok = await run(() => deleteEntry(bibleId, entry.id));
    if (ok) ondeleted(entry.id);
  }

  // ── Image ──
  let fileInput = $state<HTMLInputElement>();
  async function onImage(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    const saved = await run(() => uploadEntryImage(bibleId, entry.id, file));
    if (saved) onsaved(saved);
  }
  async function dropImage() {
    const saved = await run(() => removeEntryImage(bibleId, entry.id));
    if (saved) onsaved(saved);
  }

  // ── Image générée (R5) : proposée d'abord, posée seulement si on la garde ──
  let proposal = $state<{ url: string; blob: Blob } | null>(null);
  let generating = $state(false);
  function dropProposal() {
    if (proposal) URL.revokeObjectURL(proposal.url);
    proposal = null;
  }
  async function generate() {
    generating = true;
    const blob = await run(() => generateEntryImage(bibleId, entry.id));
    generating = false;
    if (!blob) return;
    dropProposal();
    proposal = { url: URL.createObjectURL(blob), blob };
  }
  async function keepProposal() {
    if (!proposal) return;
    const p = proposal;
    const ext = p.blob.type === "image/png" ? "png" : "jpg";
    const file = new File([p.blob], `${entry.name}.${ext}`, { type: p.blob.type || "image/jpeg" });
    const saved = await run(() => uploadEntryImage(bibleId, entry.id, file));
    if (saved) {
      onsaved(saved);
      dropProposal();
    }
  }
  async function useReference(imageId: string) {
    const saved = await run(() => entryImageFromReference(bibleId, entry.id, imageId));
    if (saved) {
      dropProposal();
      onsaved(saved);
    }
  }
  $effect(() => () => untrack(() => proposal && URL.revokeObjectURL(proposal.url)));

  // Ouverte depuis « Zones floues » : le champ manquant passe au premier plan.
  let bodyEl = $state<HTMLElement | null>(null);
  let headEl = $state<HTMLElement | null>(null);
  let flashed = $state<string | null>(null);
  $effect(() => {
    const key = focusField;
    void entry.id;
    if (!key) return;
    const t = setTimeout(() => {
      if (key === "image") {
        headEl?.querySelector<HTMLElement>(".visual-actions button")?.focus();
        flashed = "image";
      } else {
        const el = bodyEl?.querySelector<HTMLElement>(`[data-field="${key}"]`);
        if (!el) return;
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.querySelector<HTMLElement>("textarea, input")?.focus({ preventScroll: true });
        flashed = key;
      }
      setTimeout(() => (flashed = null), 1600);
    }, 340);
    return () => clearTimeout(t);
  });

  // ── Liens ──
  const byId = $derived(new Map(entries.map((e) => [e.id, e])));
  const outgoing = $derived(links.filter((l) => l.from_id === entry.id));
  const incoming = $derived(links.filter((l) => l.to_id === entry.id));
  let linkTarget = $state("");
  let linkRelation = $state("");
  const targets = $derived(
    entries.filter((e) => e.id !== entry.id).sort((a, b) => a.name.localeCompare(b.name, "fr")),
  );

  async function addLink(e: SubmitEvent) {
    e.preventDefault();
    if (!linkTarget) return;
    const link = await run(() => createLink(bibleId, entry.id, linkTarget, linkRelation.trim()));
    if (link) {
      onlinks([...links, link]);
      linkTarget = "";
      linkRelation = "";
    }
  }

  async function removeLink(id: string) {
    const ok = await run(() => deleteLink(bibleId, id));
    if (ok) onlinks(links.filter((l) => l.id !== id));
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") onclose();
    if ((e.metaKey || e.ctrlKey) && e.key === "s") {
      e.preventDefault();
      if (dirty && !saving) void save();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="layer" use:portal>
<div class="scrim" transition:fade={{ duration: 180 }} onclick={onclose} aria-hidden="true"></div>

<aside class="sheet" transition:fly={{ x: 40, duration: 320, opacity: 0 }} aria-label="Fiche : {entry.name}">
  <header class="head" style="--tint: {look.tint}" bind:this={headEl}>
    <div class="visual" class:flash={flashed === "image"}>
      {#if proposal}
        <img src={proposal.url} alt="Proposition pour {entry.name}" />
      {:else if entry.image_url}
        <img src={entry.image_url} alt="" />
      {:else}
        <span class="glyph"><Icon name={look.icon} size={34} /></span>
      {/if}
      <div class="visual-actions">
        {#if proposal}
          <button class="chip-btn strong" onclick={keepProposal} disabled={saving}>
            <Icon name="check" size={15} /> Garder
          </button>
          <button class="chip-btn" onclick={generate} disabled={saving} aria-label="Autre proposition" title="Autre proposition">
            <Icon name="dice" size={15} />
          </button>
          <button class="chip-btn" onclick={dropProposal} disabled={saving} aria-label="Écarter la proposition" title="Écarter">
            <Icon name="close" size={15} />
          </button>
        {:else}
          <button class="chip-btn" onclick={() => fileInput?.click()} disabled={saving}>
            <Icon name="image" size={15} /> {entry.image_url ? "Changer" : "Ajouter une image"}
          </button>
          <button class="chip-btn" onclick={generate} disabled={saving} title="Générer une image d'après la fiche">
            <Icon name="sparkle" size={15} /> {generating ? "Génération…" : "Générer"}
          </button>
          {#if entry.image_url}
            <button class="chip-btn" onclick={dropImage} disabled={saving} aria-label="Retirer l'image">
              <Icon name="close" size={15} />
            </button>
          {/if}
        {/if}
      </div>
      {#if references.length && !proposal}
        <div class="ref-strip" aria-label="Références rattachées">
          {#each references.slice(0, 6) as r (r.id)}
            <button class="ref-thumb" onclick={() => useReference(r.id)} disabled={saving} title="Référence{r.caption ? ` : ${r.caption}` : ''} — cliquer pour en faire l'image de la fiche">
              <img src={r.url} alt={r.caption ?? ""} />
            </button>
          {/each}
        </div>
      {/if}
      <input
        bind:this={fileInput}
        class="visually-hidden"
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        onchange={(e) => onImage((e.currentTarget as HTMLInputElement).files)}
      />
    </div>
    <button class="close" onclick={onclose} aria-label="Fermer la fiche"><Icon name="close" /></button>
    <div class="title-zone">
      <select class="kind" bind:value={draft.kind} aria-label="Type">
        {#each kinds as k (k.kind)}<option value={k.kind}>{k.label}</option>{/each}
      </select>
      <input class="name" bind:value={draft.name} maxlength={120} aria-label="Nom" />
      {#if entry.status === "draft"}
        <p class="draft-note"><Icon name="wand" size={15} /> Proposée par l'extraction — relisez puis validez.</p>
      {/if}
    </div>
  </header>

  <div class="body" bind:this={bodyEl}>
    {#if ondossier}
      <button class="dossier-btn" onclick={ondossier}>
        <Icon name="library" size={18} />
        <span><strong>Dossier</strong><em>Le texte détaillé de la bible : parcours, histoire, nœuds…</em></span>
        <Icon name="arrow" size={16} />
      </button>
    {/if}
    <label class="field">
      <span class="label">Autres noms <em>séparés par des virgules</em></span>
      <input bind:value={draft.aliases} placeholder="Surnoms, titres, autres graphies…" />
    </label>

    <label class="field" data-field="summary" class:flash={flashed === "summary"}>
      <span class="label">Résumé <em>ce que le Maître de Jeu lit d'abord</em></span>
      <textarea class="story" rows="3" bind:value={draft.summary} maxlength={600} placeholder="Une ou deux phrases : ce que c'est, et pourquoi ça compte."></textarea>
    </label>

    <div class="fields">
      {#each spec.fields as f (f.key)}
        {@const empty = !(draft.fields[f.key] ?? "").trim()}
        <label class="field" class:empty data-field={f.key} class:flash={flashed === f.key}>
          <span class="label">{f.label}{#if f.type === "list"} <em>un élément par ligne</em>{/if}</span>
          <textarea
            rows={f.type === "list" ? 3 : 2}
            value={draft.fields[f.key] ?? ""}
            oninput={(e) => (draft.fields[f.key] = (e.currentTarget as HTMLTextAreaElement).value)}
            placeholder={f.hint}
          ></textarea>
        </label>
      {/each}
    </div>

    <label class="field">
      <span class="label">Notes libres</span>
      <textarea class="story" rows="6" bind:value={draft.body_md} placeholder="Tout le reste : histoire, détails, idées…"></textarea>
    </label>

    <section class="links">
      <h3>Liens</h3>
      {#if outgoing.length === 0 && incoming.length === 0}
        <p class="muted">Aucun lien pour l'instant.</p>
      {/if}
      <ul>
        {#each outgoing as l (l.id)}
          {@const other = byId.get(l.to_id)}
          {#if other}
            <li>
              <span class="rel">{l.relation || "lié à"}</span>
              <button class="target" onclick={() => onselect(other.id)}>
                <Icon name={KIND_LOOK[other.kind].icon} size={15} /> {other.name}
              </button>
              <button class="x" onclick={() => removeLink(l.id)} aria-label="Retirer le lien"><Icon name="close" size={14} /></button>
            </li>
          {/if}
        {/each}
        {#each incoming as l (l.id)}
          {@const other = byId.get(l.from_id)}
          {#if other}
            <li class="in">
              <button class="target" onclick={() => onselect(other.id)}>
                <Icon name={KIND_LOOK[other.kind].icon} size={15} /> {other.name}
              </button>
              <span class="rel">{l.relation || "lié à"} cette entrée</span>
            </li>
          {/if}
        {/each}
      </ul>
      <form class="add-link" onsubmit={addLink}>
        <input bind:value={linkRelation} placeholder="relation (« vit à »…)" maxlength={80} aria-label="Relation" />
        <select bind:value={linkTarget} aria-label="Entrée à relier">
          <option value="">Relier à…</option>
          {#each targets as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
        </select>
        <Button size="sm" variant="secondary" type="submit" disabled={!linkTarget || saving}><Icon name="link" size={15} /></Button>
      </form>
    </section>
  </div>

  <footer class="foot">
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="foot-row">
      {#if confirmDelete}
        <span class="confirm">Supprimer cette entrée ?</span>
        <Button size="sm" variant="ghost" onclick={() => (confirmDelete = false)}>Annuler</Button>
        <Button size="sm" variant="danger" onclick={remove} disabled={saving}>Supprimer</Button>
      {:else}
        <Button size="sm" variant="ghost" onclick={() => (confirmDelete = true)} aria-label="Supprimer l'entrée">
          <Icon name="trash" size={16} />
        </Button>
        <span class="spacer"></span>
        {#if entry.status === "canon" && (entry.kind === "location" || entry.kind === "quest")}
          <!-- « Jouer ici » (R5) : tester une scène de sa bible en un clic. -->
          <Button size="md" variant="secondary" href={`#/univers/${bibleId}/jouer/${entry.id}`}>
            <Icon name="play" size={16} /> Jouer ici
          </Button>
        {/if}
        {#if entry.status === "draft"}
          <Button size="md" onclick={() => save("canon")} disabled={saving || !draft.name.trim()}>
            <Icon name="check" size={17} /> Valider
          </Button>
        {:else}
          <Button loading={saving} size="md" onclick={() => save()} disabled={!dirty || saving || !draft.name.trim()}>
            {saving ? "Enregistrement…" : dirty ? "Enregistrer" : "Enregistré"}
          </Button>
        {/if}
      {/if}
    </div>
  </footer>
</aside>
</div>

<style>
  .layer {
    position: relative;
    z-index: 40;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 30;
    background: rgb(23 21 18 / 0.35);
  }
  .sheet {
    position: fixed;
    z-index: 31;
    top: var(--lf-space-2);
    right: var(--lf-space-2);
    bottom: var(--lf-space-2);
    width: min(560px, calc(100vw - 2 * var(--lf-space-2)));
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--lf-surface);
    border-radius: var(--lf-radius-xl);
    box-shadow: var(--lf-shadow-lg);
  }
  .head {
    position: relative;
    flex: none;
    background: var(--lf-ink);
    color: var(--lf-on-ink);
  }
  .visual {
    position: relative;
    height: 150px;
    display: grid;
    place-items: center;
    background: color-mix(in oklab, var(--tint), var(--lf-ink) 70%);
    overflow: hidden;
  }
  .visual img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .visual::after {
    content: "";
    position: absolute;
    inset: 40% 0 0;
    background: linear-gradient(transparent, var(--lf-ink));
    pointer-events: none;
  }
  .glyph {
    color: color-mix(in oklab, var(--tint), white 45%);
    opacity: 0.85;
  }
  .visual-actions {
    position: absolute;
    z-index: 1;
    top: var(--lf-space-3);
    left: var(--lf-space-3);
    display: flex;
    gap: var(--lf-space-1);
  }
  .field.flash,
  .visual.flash {
    animation: flash 1.6s ease-out;
  }
  @keyframes flash {
    0%,
    40% {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--lf-accent) 55%, transparent);
    }
    100% {
      box-shadow: 0 0 0 3px transparent;
    }
  }
  .field {
    border-radius: 8px;
  }
  .dossier-btn {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 12px 14px;
    border-radius: 12px;
    border: 1px solid var(--lf-border);
    background: linear-gradient(120deg, color-mix(in srgb, var(--tint, var(--lf-accent)) 10%, var(--lf-bg)), var(--lf-bg));
    color: var(--lf-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .dossier-btn:hover {
    border-color: var(--lf-accent);
  }
  .dossier-btn span {
    flex: 1;
    display: grid;
  }
  .dossier-btn em {
    font-style: normal;
    font-size: var(--lf-text-xs);
    color: var(--lf-text-dim);
  }
  .ref-strip {
    position: absolute;
    z-index: 1;
    right: var(--lf-space-3);
    bottom: var(--lf-space-3);
    display: flex;
    gap: 4px;
  }
  .ref-thumb {
    width: 36px;
    height: 36px;
    padding: 0;
    overflow: hidden;
    border-radius: 8px;
    border: 2px solid rgb(255 255 255 / 0.7);
    background: none;
    cursor: pointer;
    box-shadow: 0 2px 6px rgb(0 0 0 / 0.4);
  }
  .ref-thumb img {
    position: static;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .ref-thumb:hover {
    border-color: #fff;
  }
  .chip-btn.strong {
    background: var(--lf-accent);
    color: var(--lf-bg);
  }
  .chip-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--lf-radius-sm);
    background: rgb(23 21 18 / 0.6);
    backdrop-filter: blur(6px);
    color: var(--lf-on-ink);
    font-family: var(--lf-font-label);
    font-weight: 600;
    font-size: 0.9rem;
    cursor: pointer;
  }
  .chip-btn:hover {
    background: rgb(23 21 18 / 0.8);
  }
  .close {
    position: absolute;
    z-index: 1;
    top: var(--lf-space-3);
    right: var(--lf-space-3);
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    border: 0;
    border-radius: var(--lf-radius-sm);
    background: rgb(23 21 18 / 0.6);
    color: var(--lf-on-ink);
    cursor: pointer;
  }
  .title-zone {
    position: relative;
    margin-top: -48px;
    padding: 0 var(--lf-space-6) var(--lf-space-5);
  }
  .kind {
    border: 0;
    padding: 2px 0;
    background: none;
    color: color-mix(in oklab, var(--tint), white 50%);
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 1rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    cursor: pointer;
  }
  .kind option {
    color: var(--lf-text);
  }
  .name {
    display: block;
    width: 100%;
    border: 0;
    border-bottom: 1px solid transparent;
    background: none;
    color: var(--lf-on-ink);
    font-family: var(--lf-font-display);
    font-size: 2.4rem;
    line-height: 1.1;
  }
  .name:focus {
    outline: none;
    border-bottom-color: var(--lf-accent);
  }
  .draft-note {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: var(--lf-space-2);
    font-size: var(--lf-text-sm);
    color: #e7a58f;
  }

  .body {
    flex: 1;
    overflow-y: auto;
    display: grid;
    align-content: start;
    gap: var(--lf-space-5);
    padding: var(--lf-space-6);
  }
  .fields {
    display: grid;
    gap: var(--lf-space-4);
    padding: var(--lf-space-5);
    background: var(--lf-surface-sunken);
    border-radius: var(--lf-radius-lg);
  }
  .field {
    display: grid;
    gap: 6px;
  }
  .label {
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 1.02rem;
  }
  .label em {
    font-family: var(--lf-font-ui);
    font-style: normal;
    font-weight: 400;
    font-size: var(--lf-text-xs);
    color: var(--lf-text-faint);
  }
  .field.empty .label::after {
    content: " · à remplir";
    font-family: var(--lf-font-ui);
    font-weight: 500;
    font-size: var(--lf-text-xs);
    color: var(--lf-accent);
  }
  input,
  textarea,
  select {
    padding: var(--lf-space-2) var(--lf-space-3);
    background: var(--lf-surface-raised);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    font-size: 0.95rem;
  }
  textarea {
    resize: vertical;
    line-height: 1.5;
  }
  .story {
    font-family: var(--lf-font-story);
    font-size: 1.05rem;
  }
  input:focus,
  textarea:focus,
  select:focus {
    outline: none;
    border-color: var(--lf-accent);
    box-shadow: 0 0 0 3px var(--lf-accent-soft);
  }
  .head input,
  .head select {
    padding: 0;
    box-shadow: none;
  }
  .head input:focus,
  .head select:focus {
    box-shadow: none;
  }

  .links h3 {
    margin-bottom: var(--lf-space-2);
    font-family: var(--lf-font-label);
    font-weight: 700;
    font-size: 1.02rem;
  }
  .links ul {
    display: grid;
    gap: 4px;
    padding: 0;
    list-style: none;
  }
  .links li {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    font-size: var(--lf-text-sm);
  }
  .rel {
    color: var(--lf-text-dim);
  }
  .target {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-sm);
    background: var(--lf-surface-raised);
    font-weight: 500;
    cursor: pointer;
  }
  .target:hover {
    border-color: var(--lf-accent);
  }
  .x {
    margin-left: auto;
    border: 0;
    background: none;
    color: var(--lf-text-faint);
    cursor: pointer;
  }
  .x:hover {
    color: var(--lf-danger);
  }
  .add-link {
    display: grid;
    grid-template-columns: 1fr 1fr auto;
    gap: var(--lf-space-2);
    margin-top: var(--lf-space-3);
  }
  .muted {
    font-size: var(--lf-text-sm);
    color: var(--lf-text-faint);
  }

  .foot {
    flex: none;
    padding: var(--lf-space-3) var(--lf-space-5);
    border-top: 1px solid var(--lf-border);
    background: var(--lf-surface-raised);
  }
  .foot-row {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
  }
  .spacer {
    flex: 1;
  }
  .confirm {
    flex: 1;
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
  .error {
    margin-bottom: var(--lf-space-2);
    color: var(--lf-danger);
    font-size: var(--lf-text-sm);
  }
  @media (max-width: 600px) {
    .sheet {
      inset: var(--lf-space-8) 0 0 0;
      width: 100%;
      padding-bottom: env(safe-area-inset-bottom);
      border-radius: var(--lf-radius-xl) var(--lf-radius-xl) 0 0;
    }
    .add-link {
      grid-template-columns: 1fr auto;
    }
    .add-link input {
      grid-column: 1 / -1;
    }
  }
</style>
