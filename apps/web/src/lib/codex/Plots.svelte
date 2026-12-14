<script lang="ts">
  import { fade } from "svelte/transition";
  import { ApiError, createEntry, updateEntry, type CodexEntry } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { matchEntries } from "./inbox";
  import { KIND_LOOK } from "./kinds";

  // Trames (R5) : les histoires que les parties peuvent suivre — quêtes,
  // intrigues, conflits. Chaque trame se construit ici (enjeu, déclencheur,
  // étapes, issues), s'écrit en long dans son dossier (dans la bible) et se
  // joue d'un clic : la partie s'ouvre dessus, avec la trame pour fil rouge.
  let {
    bibleId,
    entries,
    onsaved,
    onselect,
    ondossier,
    onwrite,
  }: {
    bibleId: string;
    entries: CodexEntry[];
    onsaved: (entry: CodexEntry) => void;
    /** Ouvre la fiche (volet latéral). */
    onselect: (id: string) => void;
    ondossier: (id: string) => void;
    onwrite: (text: string) => void;
  } = $props();

  const tint = KIND_LOOK.quest.tint;
  const plots = $derived(
    entries
      .filter((e) => e.kind === "quest")
      .sort((a, b) => Number(a.status === "draft") - Number(b.status === "draft") || a.sort_order - b.sort_order || a.name.localeCompare(b.name)),
  );

  let error = $state<string | null>(null);
  let saving = $state<string | null>(null);

  const text = (e: CodexEntry, k: string) => {
    const v = e.fields[k];
    return Array.isArray(v) ? v.join("\n") : (v ?? "");
  };
  const list = (e: CodexEntry, k: string): string[] => {
    const v = e.fields[k];
    // Toujours une copie : les étapes se réordonnent sur ce tableau, et muter
    // celui de la fiche ferait croire qu'il n'y a rien à enregistrer.
    return Array.isArray(v) ? [...v] : v ? v.split("\n").filter((s) => s.trim()) : [];
  };

  async function saveField(e: CodexEntry, key: string, value: string | string[]) {
    const same = Array.isArray(value) ? JSON.stringify(value) === JSON.stringify(list(e, key)) : value.trim() === text(e, key).trim();
    if (same) return;
    saving = e.id;
    error = null;
    try {
      onsaved(await updateEntry(bibleId, e.id, { fields: { ...e.fields, [key]: value } }));
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La trame n'a pas pu être enregistrée.";
    } finally {
      saving = null;
    }
  }

  // ── Étapes ──
  function setStep(e: CodexEntry, i: number, value: string) {
    const steps = list(e, "objectives");
    if (value.trim() === (steps[i] ?? "").trim()) return;
    steps[i] = value.trim();
    void saveField(e, "objectives", steps.filter(Boolean));
  }
  function moveStep(e: CodexEntry, i: number, by: -1 | 1) {
    const steps = list(e, "objectives");
    const j = i + by;
    if (j < 0 || j >= steps.length) return;
    [steps[i], steps[j]] = [steps[j], steps[i]];
    void saveField(e, "objectives", steps);
  }
  function dropStep(e: CodexEntry, i: number) {
    void saveField(
      e,
      "objectives",
      list(e, "objectives").filter((_, k) => k !== i),
    );
  }
  let adding = $state<Record<string, string>>({});
  function addStep(e: CodexEntry, ev: SubmitEvent) {
    ev.preventDefault();
    const v = (adding[e.id] ?? "").trim();
    if (!v) return;
    adding[e.id] = "";
    void saveField(e, "objectives", [...list(e, "objectives"), v]);
  }
  let addingOutcome = $state<Record<string, string>>({});
  function addOutcome(e: CodexEntry, ev: SubmitEvent) {
    ev.preventDefault();
    const v = (addingOutcome[e.id] ?? "").trim();
    if (!v) return;
    addingOutcome[e.id] = "";
    void saveField(e, "outcomes", [...list(e, "outcomes"), v]);
  }

  /** Fiches nommées par un texte (hors la trame elle-même) : lieux, figures… */
  const cast = (e: CodexEntry, s: string) => matchEntries(s, entries).filter((x) => x.id !== e.id).slice(0, 5);

  // ── Nouvelle trame ──
  let newName = $state("");
  let creating = $state(false);
  async function create(ev: SubmitEvent) {
    ev.preventDefault();
    const name = newName.trim();
    if (!name) return;
    creating = true;
    error = null;
    try {
      const entry = await createEntry(bibleId, { kind: "quest", name });
      onsaved(entry);
      newName = "";
      requestAnimationFrame(() =>
        document.getElementById(`plot-${entry.id}`)?.querySelector<HTMLTextAreaElement>("textarea")?.focus(),
      );
    } catch (err) {
      error = err instanceof ApiError ? err.message : "La trame n'a pas pu être créée.";
    } finally {
      creating = false;
    }
  }

  const grow = (el: HTMLTextAreaElement) => {
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    fit();
    el.addEventListener("input", fit);
    return { destroy: () => el.removeEventListener("input", fit) };
  };
</script>

<section class="plots" style="--tint: {tint}">
  <header class="intro">
    <div>
      <h2>Trames</h2>
      <p>Quêtes, intrigues, conflits : les histoires que vos parties peuvent suivre. Posez l'enjeu et les étapes ici, écrivez le scénario dans le dossier, puis jouez-la.</p>
    </div>
    <form class="new" onsubmit={create}>
      <input bind:value={newName} placeholder="Nom d'une nouvelle trame…" aria-label="Nom de la nouvelle trame" maxlength="120" />
      <Button size="sm" type="submit" disabled={creating || !newName.trim()}><Icon name="plus" size={15} /> Créer</Button>
    </form>
  </header>

  {#if error}<p class="error" role="alert" transition:fade={{ duration: 150 }}>{error}</p>{/if}

  {#if !plots.length}
    <div class="empty">
      <Icon name="quest" size={34} />
      <p><strong>Aucune trame pour l'instant.</strong></p>
      <p>Donnez-lui un nom ci-dessus : une quête à mener, une intrigue qui couve, un conflit entre factions. L'extraction depuis la bible en repère aussi.</p>
    </div>
  {/if}

  {#each plots as e (e.id)}
    {@const steps = list(e, "objectives")}
    {@const outcomes = list(e, "outcomes")}
    <article class="plot" id="plot-{e.id}" class:draft={e.status === "draft"}>
      <header class="head">
        <div class="title">
          <p class="kicker">
            Trame{#if e.status === "draft"}<span class="chip">brouillon</span>{/if}
            {#if saving === e.id}<span class="saving">enregistrement…</span>{/if}
          </p>
          <h3><button class="name" onclick={() => onselect(e.id)}>{e.name}</button></h3>
          {#if e.summary}<p class="summary">{e.summary}</p>{/if}
        </div>
        <div class="actions">
          <Button size="sm" href="#/univers/{bibleId}/jouer/{e.id}"><Icon name="play" size={14} /> Jouer cette trame</Button>
          <Button size="sm" variant="secondary" onclick={() => ondossier(e.id)}><Icon name="library" size={14} /> Scénario</Button>
          <Button size="sm" variant="ghost" onclick={() => onwrite(`Travaillons la trame « ${e.name} » : `)}><Icon name="feather" size={14} /> Creuser</Button>
        </div>
      </header>

      <div class="frame">
        <label class="cell">
          <span class="label">Enjeu</span>
          <textarea
            use:grow
            rows="2"
            value={text(e, "stakes")}
            placeholder="Ce qui est en jeu, ce qui arrive si personne n'agit."
            onblur={(ev) => saveField(e, "stakes", ev.currentTarget.value)}
          ></textarea>
        </label>
        <label class="cell">
          <span class="label">Déclencheur</span>
          <textarea
            use:grow
            rows="2"
            value={text(e, "hook")}
            placeholder="Ce qui lance l'histoire, comment les personnages y entrent."
            onblur={(ev) => saveField(e, "hook", ev.currentTarget.value)}
          ></textarea>
        </label>
      </div>

      <div class="steps">
        <span class="label">Étapes</span>
        <ol>
          {#each steps as s, i (i + s)}
            <li>
              <span class="num">{i + 1}</span>
              <div class="step">
                <textarea use:grow rows="1" value={s} aria-label="Étape {i + 1}" onblur={(ev) => setStep(e, i, ev.currentTarget.value)}></textarea>
                {#if cast(e, s).length}
                  <div class="cast">
                    {#each cast(e, s) as x (x.id)}
                      <button class="who" style="--c: {KIND_LOOK[x.kind].tint}" onclick={() => onselect(x.id)}>
                        <Icon name={KIND_LOOK[x.kind].icon} size={12} /> {x.name}
                      </button>
                    {/each}
                  </div>
                {/if}
              </div>
              <div class="tools">
                <button onclick={() => moveStep(e, i, -1)} disabled={i === 0} aria-label="Monter l'étape {i + 1}" title="Monter">↑</button>
                <button onclick={() => moveStep(e, i, 1)} disabled={i === steps.length - 1} aria-label="Descendre l'étape {i + 1}" title="Descendre">↓</button>
                <button onclick={() => dropStep(e, i)} aria-label="Retirer l'étape {i + 1}" title="Retirer"><Icon name="close" size={13} /></button>
              </div>
            </li>
          {/each}
        </ol>
        <form class="add" onsubmit={(ev) => addStep(e, ev)}>
          <span class="num ghost">{steps.length + 1}</span>
          <input bind:value={adding[e.id]} placeholder={steps.length ? "Étape suivante…" : "Première étape : où, avec qui, ce qui s'y joue…"} aria-label="Nouvelle étape" />
          <Button size="sm" variant="ghost" type="submit">Ajouter</Button>
        </form>
      </div>

      <div class="outcomes">
        <span class="label">Issues possibles</span>
        <ul>
          {#each outcomes as o, i (i + o)}
            <li>
              <span>{o}</span>
              <button
                onclick={() => saveField(e, "outcomes", outcomes.filter((_, k) => k !== i))}
                aria-label="Retirer l'issue {i + 1}"
                title="Retirer"><Icon name="close" size={12} /></button
              >
            </li>
          {/each}
          <li class="add-outcome">
            <form onsubmit={(ev) => addOutcome(e, ev)}>
              <input bind:value={addingOutcome[e.id]} placeholder={outcomes.length ? "Une autre issue…" : "Victoire, échec, retournement…"} aria-label="Nouvelle issue" />
            </form>
          </li>
        </ul>
      </div>
    </article>
  {/each}
</section>

<style>
  .plots {
    margin-top: var(--lf-space-4);
    display: grid;
    gap: var(--lf-space-4);
  }
  .intro {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: var(--lf-space-3);
  }
  .intro h2 {
    margin: 0;
    font-family: var(--lf-font-display);
    font-size: var(--lf-text-xl, 1.5rem);
  }
  .intro p {
    margin: 4px 0 0;
    max-width: 62ch;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .new {
    display: flex;
    gap: 6px;
  }
  .new input,
  .add input,
  .add-outcome input {
    min-width: 0;
    padding: 7px 10px;
    border-radius: 10px;
    border: 1px solid var(--lf-border);
    background: var(--lf-surface);
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-sm);
  }
  .new input {
    width: 260px;
  }
  .error {
    margin: 0;
    color: var(--lf-danger, #b3261e);
    font-size: var(--lf-text-sm);
  }
  .empty {
    display: grid;
    justify-items: center;
    gap: 4px;
    padding: var(--lf-space-6, 32px);
    border: 1px dashed var(--lf-border);
    border-radius: var(--lf-radius-xl);
    color: var(--lf-text-dim);
    text-align: center;
  }
  .empty p {
    margin: 0;
    max-width: 52ch;
  }
  .plot {
    display: grid;
    gap: var(--lf-space-4);
    padding: var(--lf-space-4) var(--lf-space-5, 24px);
    border-radius: var(--lf-radius-xl);
    border: 1px solid var(--lf-border);
    border-top: 4px solid var(--tint);
    background: var(--lf-surface);
    box-shadow: var(--lf-shadow-sm);
  }
  .plot.draft {
    border-top-style: dashed;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    justify-content: space-between;
    gap: var(--lf-space-3);
  }
  .title {
    min-width: 0;
    flex: 1 1 320px;
  }
  .kicker {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: var(--lf-text-xs);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--tint);
  }
  .chip {
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px dashed currentColor;
    letter-spacing: 0.04em;
  }
  .saving {
    color: var(--lf-text-dim);
    letter-spacing: 0;
    text-transform: none;
  }
  .head h3 {
    margin: 2px 0 0;
    font-family: var(--lf-font-display);
    font-size: 1.45rem;
    line-height: 1.15;
  }
  .name {
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .name:hover {
    text-decoration: underline;
    text-decoration-color: var(--tint);
  }
  .summary {
    margin: 4px 0 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .label {
    display: block;
    margin-bottom: 4px;
    font-size: var(--lf-text-xs);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--lf-text-dim);
  }
  .frame {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: var(--lf-space-3);
  }
  textarea {
    width: 100%;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid transparent;
    background: var(--lf-bg);
    color: var(--lf-text);
    font: inherit;
    font-size: var(--lf-text-sm);
    line-height: 1.5;
    resize: none;
    overflow: hidden;
  }
  textarea:hover {
    border-color: var(--lf-border);
  }
  textarea:focus {
    border-color: var(--tint);
    outline: none;
    background: var(--lf-surface);
  }
  .steps ol {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
    counter-reset: none;
  }
  .steps li,
  .add {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) auto;
    align-items: start;
    gap: 8px;
  }
  .num {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    margin-top: 5px;
    border-radius: 50%;
    background: var(--tint);
    color: white;
    font-size: var(--lf-text-xs);
    font-weight: 700;
  }
  .num.ghost {
    margin-top: 3px;
    background: none;
    border: 1px dashed var(--lf-border);
    color: var(--lf-text-dim);
  }
  .cast {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 4px;
  }
  .who {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--c) 40%, transparent);
    background: color-mix(in srgb, var(--c) 8%, transparent);
    color: var(--c);
    font: inherit;
    font-size: var(--lf-text-xs);
    cursor: pointer;
  }
  .tools {
    display: flex;
    gap: 2px;
    margin-top: 4px;
    opacity: 0.35;
    transition: opacity 0.15s;
  }
  .steps li:hover .tools,
  .tools:focus-within {
    opacity: 1;
  }
  .tools button,
  .outcomes li button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 0;
    border-radius: 6px;
    background: none;
    color: var(--lf-text-dim);
    font: inherit;
    cursor: pointer;
  }
  .tools button:hover:not(:disabled),
  .outcomes li button:hover {
    background: var(--lf-bg);
    color: var(--lf-text);
  }
  .tools button:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .add {
    margin-top: 6px;
    align-items: center;
  }
  .outcomes ul {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .outcomes li:not(.add-outcome) {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 3px 4px 3px 12px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--tint) 9%, var(--lf-bg));
    font-size: var(--lf-text-sm);
  }
  .add-outcome input {
    width: 220px;
    border-radius: 999px;
    border-style: dashed;
    background: none;
  }
</style>
