<script lang="ts">
  import Thinking from "../ui/Thinking.svelte";
  import { fly } from "svelte/transition";
  import {
    ApiError,
    createCharacter,
    embodyAnswers,
    embodyQuiz,
    GENERIC_FIELDS,
    getSheetSchema,
    suggestSheetField,
    validateSheet,
    type CharacterCard,
    type QuizQuestion,
    type SheetField,
    type SheetIssue,
  } from "../api";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import { inline } from "../codex/md";

  // Création de personnage (portage de la v1) : le questionnaire éclair (l'IA
  // pose quelques questions à choix, puis écrit la fiche) ou la forge
  // complète (fiche dérivée de la bible, chips du canon, ✨ par champ, relecture
  // de cohérence avant de forger). Le personnage créé revient à l'appelant.
  let {
    bibleId,
    mode,
    oncreated,
    oncancel,
  }: {
    bibleId: string;
    mode: "quiz" | "forge";
    oncreated: (c: CharacterCard) => void;
    oncancel: () => void;
  } = $props();

  let error = $state<string | null>(null);
  const fail = (err: unknown, fallback: string) => (error = err instanceof ApiError ? err.message : fallback);

  // ── Questionnaire éclair ──
  let questions = $state<QuizQuestion[] | null>(null);
  /** Choix par étape : index, réponse libre (texte), -1 = passé, null = rien. */
  let picks = $state<Array<number | string | null>>([]);
  let step = $state(0);
  let writing = $state(false);

  async function loadQuiz() {
    try {
      questions = await embodyQuiz(bibleId);
      picks = questions.map(() => null);
    } catch (err) {
      fail(err, "Le questionnaire n'a pas pu être composé.");
    }
  }

  const q = $derived(questions?.[step] ?? null);
  const pick = $derived(picks[step] ?? null);
  const chosen = $derived(q && typeof pick === "number" && pick >= 0 ? q.choices[pick] : null);
  const custom = $derived(typeof pick === "string" ? pick : "");

  function choose(i: number) {
    picks[step] = i;
  }
  function next() {
    if (!questions) return;
    if (step < questions.length - 1) step++;
    else void finishQuiz();
  }
  function skip() {
    picks[step] = -1;
    next();
  }

  async function finishQuiz() {
    if (!questions) return;
    writing = true;
    error = null;
    const answers = questions.flatMap((qq, i) => {
      const p = picks[i];
      if (typeof p === "number" && p >= 0) return [{ question: qq.question, answer: qq.choices[p].label }];
      if (typeof p === "string" && p.trim()) return [{ question: qq.question, answer: p.trim() }];
      return [];
    });
    try {
      oncreated(await embodyAnswers(bibleId, answers));
    } catch (err) {
      fail(err, "Le personnage n'a pas pu être écrit.");
      writing = false;
    }
  }

  // ── Forge complète ──
  let fields = $state<SheetField[] | null>(null);
  let fromBible = $state(false);
  let values = $state<Record<string, string>>({});
  let sparking = $state<string | null>(null);
  let issues = $state<SheetIssue[]>([]);
  let forging = $state<"check" | "save" | null>(null);

  async function loadForge() {
    try {
      const r = await getSheetSchema(bibleId);
      fromBible = r.status === "ready";
      fields = r.status === "ready" ? r.schema.fields : GENERIC_FIELDS;
    } catch {
      fields = GENERIC_FIELDS;
    }
    values = Object.fromEntries(fields.map((f) => [f.key, ""]));
  }

  const met = (conds: SheetField["show_if"]) =>
    (conds ?? []).some((c) => {
      const v = (values[c.field] ?? "").trim().toLowerCase();
      return v !== "" && c.values.some((x) => x.trim().toLowerCase() === v);
    });
  const visible = (f: SheetField) => (!(f.show_if ?? []).length || met(f.show_if)) && !met(f.hide_if);

  function sheet(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of fields ?? []) {
      const v = (values[f.key] ?? "").trim();
      if (visible(f) && v) out[f.key] = v;
    }
    return out;
  }

  async function spark(f: SheetField) {
    sparking = f.key;
    error = null;
    try {
      const { value } = await suggestSheetField(bibleId, f.key, sheet());
      if (f.type !== "select" || f.options.includes(value)) values[f.key] = value;
    } catch (err) {
      fail(err, "Pas de proposition pour ce champ.");
    } finally {
      sparking = null;
    }
  }

  const labelOf = (key: string) => fields?.find((f) => f.key === key)?.label ?? key;
  const blocking = $derived(issues.some((i) => i.severity === "blocking"));

  async function forge(e: SubmitEvent) {
    e.preventDefault();
    const s = sheet();
    const name = (s.name ?? "").trim();
    if (!name) {
      error = "Un nom, au moins.";
      return;
    }
    const missing = (fields ?? []).filter((f) => f.required && visible(f) && !s[f.key]);
    if (missing.length) {
      error = `À remplir : ${missing.map((f) => f.label).join(", ")}.`;
      return;
    }
    error = null;
    forging = "check";
    // Relecture : une incohérence bloquante avec le canon arrête la forge.
    try {
      issues = (await validateSheet(bibleId, s)).issues;
      if (issues.some((i) => i.severity === "blocking")) {
        error = "Des incohérences avec le canon bloquent la forge : corrigez, puis réessayez.";
        forging = null;
        return;
      }
    } catch {
      issues = [];
    }
    forging = "save";
    try {
      oncreated(await createCharacter(bibleId, name, s));
    } catch (err) {
      fail(err, "La forge a échoué.");
      forging = null;
    }
  }

  $effect(() => {
    if (mode === "quiz" && questions === null) void loadQuiz();
    if (mode === "forge" && fields === null) void loadForge();
  });
</script>

<div class="creator" in:fly={{ y: 8, duration: 220 }}>
  <header>
    <strong>{mode === "quiz" ? "Questionnaire éclair" : "Forge complète"}</strong>
    <button type="button" class="close" onclick={oncancel} aria-label="Fermer"><Icon name="close" size={16} /></button>
  </header>

  {#if mode === "quiz"}
    {#if writing}
      <Thinking text="Votre personnage s'écrit…" />
    {:else if !questions}
      {#if !error}<Thinking text="Les questions se composent à partir de votre univers…" />{/if}
    {:else if q}
      <p class="progress">Étape {step + 1} / {questions.length}</p>
      <h3>{q.question}</h3>
      <div class="quiz">
        <div class="choices">
          {#each q.choices as c, i (i)}
            <button type="button" class="choice" class:on={pick === i} onclick={() => choose(i)}>{@html inline(c.label)}</button>
          {/each}
          <input
            type="text"
            maxlength="120"
            placeholder="…ou écrivez votre propre réponse"
            value={custom}
            oninput={(e) => (picks[step] = e.currentTarget.value.trim() ? e.currentTarget.value : null)}
          />
        </div>
        <aside class="desc" class:filled={chosen?.description || custom.trim()}>
          {#if chosen?.description}
            <span class="d-label">{@html inline(chosen.label)}</span>
            <span>{@html inline(chosen.description)}</span>
          {:else if custom.trim()}
            <span class="d-label">Votre réponse</span>
            <span>{custom}</span>
          {:else}
            <span class="hint">Choisissez une option, ou écrivez la vôtre.</span>
          {/if}
        </aside>
      </div>
      <nav>
        <div>
          <Button variant="ghost" size="sm" disabled={step === 0} onclick={() => step--}>← Précédent</Button>
          <Button variant="ghost" size="sm" onclick={skip}>Passer</Button>
        </div>
        <Button size="sm" disabled={pick === null} onclick={next}>
          {step === questions.length - 1 ? "Créer le personnage" : "Suivant →"}
        </Button>
      </nav>
    {/if}
  {:else if !fields}
    <Thinking text="La fiche de ce monde se dessine…" />
  {:else}
    <p class="intro">
      {fromBible
        ? "Les champs viennent de votre bible : les puces sont tirées du canon, ✨ laisse l'IA proposer."
        : "Fiche générique : cette bible n'a pas encore de fiche dérivée. ✨ laisse l'IA proposer."}
    </p>
    <form class="forge" onsubmit={forge}>
      {#each fields as f (f.key)}
        {#if visible(f)}
          <div class="field">
            <div class="f-head">
              <label for={`f-${f.key}`}>{f.label}{f.required ? " *" : ""}</label>
              <button
                type="button"
                class="spark"
                onclick={() => spark(f)}
                disabled={sparking !== null}
                title="Laisser l'IA proposer"
                aria-label={`Proposer : ${f.label}`}
              >
                {sparking === f.key ? "…" : "✨"}
              </button>
            </div>
            {#if f.type === "select" && f.options.length}
              <select id={`f-${f.key}`} bind:value={values[f.key]}>
                <option value="">—</option>
                {#each f.options as o (o)}<option value={o}>{o}</option>{/each}
              </select>
            {:else}
              <input id={`f-${f.key}`} type="text" maxlength="300" placeholder={f.hint ?? ""} bind:value={values[f.key]} />
            {/if}
            {#if f.suggestions.length}
              <div class="chips">
                {#each f.suggestions as s (s)}
                  <button type="button" class="chip" class:on={values[f.key] === s} onclick={() => (values[f.key] = s)}>{s}</button>
                {/each}
              </div>
            {/if}
            {#each issues.filter((i) => i.field === f.key) as i, k (k)}
              <p class="issue" class:blocking={i.severity === "blocking"}>{i.message}</p>
            {/each}
          </div>
        {/if}
      {/each}
      {#each issues.filter((i) => !fields?.some((f) => f.key === i.field)) as i, k (k)}
        <p class="issue" class:blocking={i.severity === "blocking"}><b>{labelOf(i.field)}</b> : {i.message}</p>
      {/each}
      <div class="actions">
        <Button variant="ghost" onclick={oncancel} disabled={forging !== null}>Annuler</Button>
        <Button loading={forging !== null} type="submit" disabled={forging !== null}>
          <Icon name="feather" size={15} />
          {forging === "check" ? "Relecture de la fiche…" : forging === "save" ? "Forge…" : blocking ? "Réessayer" : "Forger"}
        </Button>
      </div>
    </form>
  {/if}

  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
  .creator {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-3);
    padding: var(--lf-space-4);
    border: 1px solid var(--lf-accent);
    border-radius: var(--lf-radius-lg, 14px);
    background: var(--lf-surface);
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  header strong {
    font-family: var(--lf-font-label);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    font-size: var(--lf-text-sm);
  }
  .close {
    border: 0;
    background: transparent;
    color: var(--lf-text-dim);
    cursor: pointer;
    display: grid;
    place-items: center;
  }
  .intro,
  .progress {
    margin: 0;
    color: var(--lf-text-dim);
    font-size: var(--lf-text-sm);
  }
  h3 {
    margin: 0;
    font-size: var(--lf-text-lg);
  }
  .quiz {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--lf-space-4);
  }
  .choices {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-2);
  }
  .choice {
    text-align: left;
    padding: var(--lf-space-2) var(--lf-space-3);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-bg, transparent);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .choice:hover {
    border-color: var(--lf-text-dim);
  }
  .choice.on {
    border-color: var(--lf-accent);
    box-shadow: inset 0 0 0 1px var(--lf-accent);
  }
  input,
  select {
    width: 100%;
    font: inherit;
    padding: var(--lf-space-2) var(--lf-space-3);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
    background: var(--lf-bg, #fff);
    color: inherit;
  }
  .desc {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-2);
    padding: var(--lf-space-3);
    border-radius: var(--lf-radius-md);
    background: var(--lf-surface-sunken);
    font-size: var(--lf-text-sm);
    line-height: 1.5;
  }
  .d-label {
    font-weight: 700;
  }
  .hint {
    color: var(--lf-text-dim);
  }
  nav {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  nav div {
    display: flex;
    gap: var(--lf-space-2);
  }
  .forge {
    display: flex;
    flex-direction: column;
    gap: var(--lf-space-3);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .f-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .f-head label {
    font-weight: 600;
    font-size: var(--lf-text-sm);
  }
  .spark {
    border: 0;
    background: transparent;
    cursor: pointer;
    font-size: 1rem;
    padding: 2px 6px;
    border-radius: var(--lf-radius-sm, 6px);
  }
  .spark:hover:not(:disabled) {
    background: var(--lf-surface-sunken);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    font: inherit;
    font-size: var(--lf-text-xs);
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px solid var(--lf-border);
    background: transparent;
    color: inherit;
    cursor: pointer;
  }
  .chip.on {
    border-color: var(--lf-accent);
    color: var(--lf-accent);
  }
  .issue {
    margin: 0;
    font-size: var(--lf-text-sm);
    color: var(--lf-text-dim);
  }
  .issue.blocking {
    color: var(--lf-danger, #b3261e);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--lf-space-3);
  }
  .error {
    margin: 0;
    color: var(--lf-danger, #b3261e);
    font-size: var(--lf-text-sm);
  }
  @media (max-width: 640px) {
    .quiz {
      grid-template-columns: 1fr;
    }
  }
</style>
