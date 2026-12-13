<script lang="ts">
  import { DEMO_PALETTES, styleFromVars, universeThemeVars, type Palette } from "../lib/theme/universe";
  import Button from "../lib/ui/Button.svelte";
  import Diamond from "../lib/ui/Diamond.svelte";
  import Eyebrow from "../lib/ui/Eyebrow.svelte";
  import Field from "../lib/ui/Field.svelte";
  import KeyHint from "../lib/ui/KeyHint.svelte";
  import ListItem from "../lib/ui/ListItem.svelte";
  import Panel from "../lib/ui/Panel.svelte";
  import RichnessRing from "../lib/ui/RichnessRing.svelte";
  import StatusChip from "../lib/ui/StatusChip.svelte";
  import TabBar from "../lib/ui/TabBar.svelte";

  // Vitrine du design system : chaque composant dans le thème principal,
  // puis le même écran dans un thème d'univers appliqué à un conteneur.
  const tabs = [
    { id: "personnage", label: "Personnage", badge: true },
    { id: "inventaire", label: "Inventaire" },
    { id: "chroniques", label: "Chroniques" },
    { id: "carte", label: "Carte" },
    { id: "quetes", label: "Quêtes", badge: true },
  ];
  let tab = $state("quetes");

  const quests = [
    { id: "q1", title: "Ce que gardaient les cavaliers", place: "Plaine du Nord", meta: "386 m" },
    { id: "q2", title: "Les qualités d'un souverain", place: "Plaine du Nord", meta: "804 m" },
    { id: "q3", title: "Le Cheval blanc", place: "Collines", meta: "7 km" },
  ];
  let quest = $state("q1");

  const palettes: Array<{ id: string; label: string; palette: Palette | null }> = [
    { id: "main", label: "Papier (principal)", palette: null },
    ...DEMO_PALETTES.map((p) => ({ id: p.name ?? "", label: p.name ?? "", palette: p })),
  ];
  let paletteId = $state("Cosmique");
  const scopeStyle = $derived(
    styleFromVars(universeThemeVars(palettes.find((p) => p.id === paletteId)?.palette)),
  );

  const swatches = [
    ["--lf-bg", "Papier"],
    ["--lf-surface", "Feuille"],
    ["--lf-text", "Encre"],
    ["--lf-text-dim", "Encre délavée"],
    ["--lf-ink", "Encre (bandeaux)"],
    ["--lf-accent", "Rouille"],
    ["--lf-live", "Sarcelle"],
    ["--lf-danger", "Danger"],
    ["--lf-border", "Trait"],
  ];
</script>

{#snippet showcase(keys: boolean)}
  <TabBar {tabs} active={tab} onchange={(id) => (tab = id)} globalKeys={keys} />
  <div class="grid">
    <div class="col">
      {#each quests as q (q.id)}
        <ListItem title={q.title} place={q.place} meta={q.meta} selected={quest === q.id} onclick={() => (quest = q.id)} />
      {/each}
    </div>
    <Panel raised title="Rencontre au gué" subtitle="Chapitre 1 · Protection">
      <p class="story">
        Le seigneur des plaines attend au gué. Ses cavaliers pourraient vous offrir une place dans
        la colonne — ou une raison de ne jamais la rejoindre.
      </p>
      <p class="objective"><Diamond /> Rejoindre la garde du gué</p>
      <div class="actions">
        <Button size="sm">Suivre</Button>
        <Button size="sm" variant="secondary">Détails</Button>
        <Button size="sm" variant="danger">Abandonner</Button>
      </div>
    </Panel>
  </div>
  <footer class="hints">
    <KeyHint label="Onglets" keys="Q / E" />
    <KeyHint label="Choisir" keys="↵" />
    <KeyHint label="Retour" keys="Échap" />
  </footer>
{/snippet}

<div class="ds">
  <header>
    <Eyebrow text="Design system" />
    <h1>PAPIER &amp; ENCRE.</h1>
    <p class="lede">
      Le confort d'une page imprimée, une typographie éditoriale, des accents rares. Hors partie,
      ce thème ; en partie, les couleurs de l'univers.
    </p>
  </header>

  <section>
    <h2>Couleurs</h2>
    <div class="swatches">
      {#each swatches as [v, name] (v)}
        <div class="swatch">
          <span class="chip" style="background: var({v})"></span>
          <span class="s-name">{name}</span>
          <code>{v}</code>
        </div>
      {/each}
    </div>
  </section>

  <section>
    <h2>Typographie</h2>
    <div class="type">
      <p class="t-display">Anton — titres d'affiche</p>
      <p class="t-label">Barlow Condensed — libellés, navigation, boutons, 01 · 02 · 03</p>
      <p class="t-story">Newsreader — la narration et le lore, pensés pour la lecture longue.</p>
      <p class="t-ui">Geist — l'interface, les boutons, les formulaires.</p>
      <p class="t-mono">Geist Mono — dés, scores techniques</p>
    </div>
  </section>

  <section>
    <h2>Éléments</h2>
    <div class="elements">
      <div class="row">
        <Button>Principal</Button>
        <Button variant="secondary">Secondaire</Button>
        <Button variant="ghost">Discret</Button>
        <Button variant="danger">Supprimer</Button>
      </div>
      <div class="row">
        <StatusChip label="En cours" tone="live" />
        <StatusChip label="Analysée" tone="accent" />
        <StatusChip label="Brouillon" />
        <RichnessRing value={7} />
        <RichnessRing value={null} />
      </div>
      <div class="field"><Field label="Nom de l'univers" placeholder="Les Marches grises" hint="Modifiable à tout moment." /></div>
    </div>
  </section>

  <section>
    <h2>Thème principal</h2>
    <div class="frame">{@render showcase(true)}</div>
  </section>

  <section>
    <h2>Thème d'univers</h2>
    <div class="picker" role="radiogroup" aria-label="Palette d'univers">
      {#each palettes as p (p.id)}
        <Button size="sm" variant={paletteId === p.id ? "primary" : "secondary"} role="radio" aria-checked={paletteId === p.id} onclick={() => (paletteId = p.id)}>
          {p.label}
        </Button>
      {/each}
    </div>
    <div class="frame scope" data-theme-scope="universe" style={scopeStyle}>
      <!-- Raccourcis Q / E réservés à la première barre : deux barres
           abonnées au clavier avanceraient de deux onglets à la fois. -->
      {@render showcase(false)}
    </div>
  </section>
</div>

<style>
  .ds {
    max-width: 1080px;
    margin: 0 auto;
    padding: var(--lf-space-10) var(--lf-space-8) var(--lf-space-16);
  }
  h1 {
    margin-top: var(--lf-space-3);
    font-family: var(--lf-font-display);
    font-weight: 400;
    font-size: var(--lf-text-3xl);
    line-height: 1;
  }
  .lede {
    max-width: 38rem;
    margin-top: var(--lf-space-4);
    font-family: var(--lf-font-story);
    font-size: 1.15rem;
    color: var(--lf-text-dim);
  }
  section {
    margin-top: var(--lf-space-12);
  }
  h2 {
    margin-bottom: var(--lf-space-4);
    font-family: var(--lf-font-mono);
    font-size: var(--lf-text-xs);
    font-weight: 500;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--lf-text-faint);
  }
  .swatches {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: var(--lf-space-4);
  }
  .swatch {
    display: grid;
    gap: 2px;
  }
  .chip {
    height: 64px;
    margin-bottom: var(--lf-space-2);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-md);
  }
  .s-name {
    font-size: var(--lf-text-sm);
    font-weight: 500;
  }
  code {
    font-family: var(--lf-font-mono);
    font-size: 0.7rem;
    color: var(--lf-text-faint);
  }
  .type {
    display: grid;
    gap: var(--lf-space-3);
  }
  .t-display {
    font-family: var(--lf-font-display);
    font-size: 2.75rem;
    line-height: 1;
  }
  .t-label {
    font-family: var(--lf-font-label);
    font-weight: 600;
    font-size: 1.4rem;
  }
  .t-story {
    font-family: var(--lf-font-story);
    font-size: 1.25rem;
  }
  .t-mono {
    font-family: var(--lf-font-mono);
    color: var(--lf-accent);
  }
  .elements {
    display: grid;
    gap: var(--lf-space-5);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--lf-space-3);
  }
  .field {
    max-width: 22rem;
  }
  .frame {
    padding: var(--lf-space-4) var(--lf-space-6) var(--lf-space-6);
    background: var(--lf-bg);
    border: 1px solid var(--lf-border);
    border-radius: var(--lf-radius-xl);
    transition: background var(--lf-dur-slow) var(--lf-ease);
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
    gap: var(--lf-space-6);
    margin-top: var(--lf-space-6);
  }
  .col {
    display: grid;
    gap: var(--lf-space-1);
    align-content: start;
  }
  .story {
    font-family: var(--lf-font-story);
    font-size: 1.1rem;
    color: var(--lf-text-dim);
  }
  .objective {
    display: flex;
    align-items: center;
    gap: var(--lf-space-2);
    margin-top: var(--lf-space-4);
    font-weight: 500;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-2);
    margin-top: var(--lf-space-5);
  }
  .hints {
    display: flex;
    justify-content: flex-end;
    gap: var(--lf-space-6);
    margin-top: var(--lf-space-6);
  }
  .picker {
    display: flex;
    flex-wrap: wrap;
    gap: var(--lf-space-2);
    margin-bottom: var(--lf-space-4);
  }
  @media (max-width: 720px) {
    .ds {
      padding: var(--lf-space-6) var(--lf-space-4) var(--lf-space-12);
    }
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
