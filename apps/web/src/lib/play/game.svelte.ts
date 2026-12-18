// État d'une partie dans le nouveau front (R3) : un objet réactif par partie,
// alimenté par /state au chargement puis par les events du narrateur.

import {
  ApiError,
  cutChapter,
  finishSession,
  getCodex,
  getSessionPalette,
  getSessionState,
  rollDice,
  setDirection,
  type CodexEntry,
  type CodexLink,
  type WorldMap,
  type RollRequest,
  type RollResult,
  type SceneView,
  type SessionState,
  type SkillEntry,
  type TalkPhase,
  emptyJournal,
  type Journal,
} from "../api";
import { universeThemeVars, type Palette } from "../theme/universe";
import { openStream } from "./stream";
import { cleanNarration, stripTrailingOptions } from "./text";

// `talk` : le tour appartient à une conversation avec ces personnages.
// L'histoire reste une seule ; l'écran range ces tours à part.
export type FeedItem = (
  | { kind: "gm"; text: string }
  | { kind: "player"; text: string }
  | { kind: "roll"; roll: RollResult }
) & { talk?: string[] | null };

/** Durée de l'animation des dés avant que le récit reprenne. */
export const ROLL_ANIMATION_MS = 1400;

export class Game {
  readonly id: string;
  state = $state<SessionState | null>(null);
  loadError = $state<string | null>(null);

  feed = $state<FeedItem[]>([]);
  /** Narration en cours de streaming (vide hors tour). */
  live = $state("");
  busy = $state(false);
  closingAct = $state(false);
  /** Le MJ vient de marquer une rupture de scène : bon moment pour clore un chapitre. */
  sceneBreak = $state(false);
  /** Retour du dernier « Clore le chapitre » (succès ou refus). */
  chapterNote = $state<{ ok: boolean; text: string } | null>(null);
  error = $state<string | null>(null);
  /** Dernière action envoyée, pour la rejouer après une coupure. */
  lastAction = $state<string | null>(null);

  scene = $state<SceneView | null>(null);
  /** Interlocuteurs de la conversation en cours ; null hors conversation. */
  talk = $state<string[] | null>(null);
  pendingRoll = $state<RollRequest | null>(null);
  /** Jet tout juste lancé, en cours d'animation. */
  rolling = $state<RollResult | null>(null);
  souffle = $state(3);
  souffleMax = $state(3);
  facts = $state<string[]>([]);
  /** Menu de jeu (R4) : lieux, rencontres, quêtes, inventaire. */
  journal = $state<Journal>(emptyJournal());
  skills = $state<SkillEntry[]>([]);

  codex = $state<Map<string, CodexEntry>>(new Map());
  /** Carte de l'univers (R5) et liens du codex, pour les routes entre lieux. */
  worldMap = $state<WorldMap | null>(null);
  codexLinks = $state<CodexLink[]>([]);
  themeVars = $state<Record<string, string>>({});

  constructor(id: string) {
    this.id = id;
  }

  async load(): Promise<void> {
    try {
      const state = await getSessionState(this.id);
      this.applyState(state);
      // Décor et ambiance : facultatifs, la partie se joue sans.
      void getSessionPalette(this.id)
        .then((p) => (this.themeVars = universeThemeVars(p as Palette | null)))
        .catch(() => {});
      void getCodex(state.bible_id)
        .then((c) => {
          this.codex = new Map(c.entries.map((e) => [e.id, e]));
          this.worldMap = c.map ?? null;
          this.codexLinks = c.links;
        })
        .catch(() => {});
    } catch (err) {
      this.loadError =
        err instanceof ApiError && err.status === 404 ? "Cette partie est introuvable." : "Chargement impossible.";
    }
  }

  applyState(state: SessionState): void {
    this.state = state;
    this.scene = state.scene;
    this.talk = state.scene?.talk?.length ? state.scene.talk : null;
    this.pendingRoll = state.pending_roll;
    this.souffle = state.souffle;
    this.souffleMax = state.souffle_max;
    this.facts = state.facts;
    this.skills = state.skills;
    this.journal = state.journal ?? emptyJournal();
    const feed: FeedItem[] = [];
    state.log.forEach((entry, i) => {
      // Quitter une conversation se raconte dans le récit principal.
      const talk = entry.talk && entry.talk.phase !== "close" ? entry.talk.with : null;
      if (entry.role === "player") {
        // Entrée vide : continuation après un jet, ou abord d'un personnage.
        if (entry.text.trim()) feed.push({ kind: "player", text: entry.text, talk });
        return;
      }
      // Récit seul quand le serveur le connaît ; sinon on retire les puces
      // d'options de la dernière réponse, affichées en boutons.
      const text = entry.narration ?? (i === state.log.length - 1 ? stripTrailingOptions(entry.text) : entry.text);
      feed.push({ kind: "gm", text: cleanNarration(text), talk });
    });
    this.feed = feed;
  }

  entry(id: string | null | undefined): CodexEntry | null {
    return id ? (this.codex.get(id) ?? null) : null;
  }

  /** Ouvre la scène 1 : réponses aux questions de mise en place. */
  async setup(answers: string[]): Promise<void> {
    await this.run("/setup", { answers }, null);
    if (!this.error) await this.refresh();
  }

  /** Joue une action (texte libre, option) — ou une réplique, en conversation. */
  act(text: string): Promise<void> {
    return this.run("/turn", this.turnBody(text, "say"), text);
  }

  private turnBody(text: string, phase: TalkPhase, talk = this.talk) {
    return talk ? { player_input: text, talk: { with: talk, phase } } : { player_input: text };
  }

  /** Voyage depuis la carte : une action comme une autre, racontée par le MJ. */
  travel(place: string): Promise<void> {
    return this.act(`Je me rends à ${place}.`);
  }

  /** Aborde un ou plusieurs personnages présents. */
  async openTalk(names: string[]): Promise<void> {
    if (this.busy || !names.length) return;
    this.talk = names;
    await this.run("/turn", this.turnBody("", "open"), null);
    if (this.error) this.talk = null;
  }

  /** Fait entrer un autre présent dans la conversation (à la prochaine réplique). */
  joinTalk(name: string): void {
    if (this.talk && !this.talk.includes(name)) this.talk = [...this.talk, name];
  }

  /** Quitte la conversation : le MJ la clôt et rend des actions. */
  async closeTalk(): Promise<void> {
    const talk = this.talk;
    if (this.busy || !talk) return;
    this.talk = null;
    await this.run("/turn", this.turnBody("", "close", talk), null);
    if (this.error) this.talk = talk;
  }

  async roll(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    try {
      const result = await rollDice(this.id);
      this.pendingRoll = null;
      this.rolling = result;
      await new Promise((r) => setTimeout(r, ROLL_ANIMATION_MS));
      // Les dés posés rejoignent le récit ; pas avant, sinon ils s'affichent deux fois.
      this.feed.push({ kind: "roll", roll: result, talk: this.talk });
      this.rolling = null;
      this.busy = false;
      // Le récit reprend là où le MJ l'avait suspendu.
      await this.run("/turn", this.turnBody("", "say"), null);
    } catch (err) {
      this.busy = false;
      this.rolling = null;
      if (err instanceof ApiError && err.code === "roll_already_pending") {
        this.pendingRoll = null;
        await this.run("/turn", this.turnBody("", "say"), null);
        return;
      }
      this.error = err instanceof Error ? err.message : String(err);
    }
  }

  async finish(): Promise<string | null> {
    this.busy = true;
    this.error = null;
    try {
      const { summary_md } = await finishSession(this.id);
      if (this.state) this.state = { ...this.state, status: "finished", summary_md };
      return summary_md;
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      return null;
    } finally {
      this.busy = false;
    }
  }

  async refresh(): Promise<void> {
    try {
      this.applyState(await getSessionState(this.id));
    } catch {
      /* l'état local reste valable */
    }
  }

  /**
   * L'auteur oriente la partie en cours : un événement que le MJ amènera au
   * prochain tour, un fil rouge revu, ou le retrait d'un événement pas encore
   * reçu. Rend le message d'erreur, ou null.
   */
  async direct(body: { event?: string; trame?: string | null; cancel_event?: string }): Promise<string | null> {
    try {
      const direction = await setDirection(this.id, body);
      if (this.state) this.state = { ...this.state, direction, trame: direction.trame };
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }

  /** Clôt un chapitre du livre avec tout ce qui a été joué depuis le précédent. */
  async closeChapter(): Promise<void> {
    this.sceneBreak = false;
    try {
      const book = await cutChapter(this.id);
      const last = book.chapters.at(-1);
      const named = last && last.title !== `Chapitre ${book.chapters.length}`;
      this.chapterNote = { ok: true, text: `Chapitre ${book.chapters.length} clos${named ? ` : « ${last.title} »` : ""}. Titre et texte se règlent dans le livre.` };
    } catch (err) {
      this.chapterNote = {
        ok: false,
        text: err instanceof ApiError && err.code === "invalid_cut" ? "Rien de nouveau depuis le dernier chapitre." : err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async run(path: string, body: unknown, playerText: string | null): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.error = null;
    this.live = "";
    this.sceneBreak = false;
    this.chapterNote = null;
    this.lastAction = playerText;
    const sent = (body as { talk?: { with: string[]; phase: TalkPhase } }).talk;
    const talk = sent && sent.phase !== "close" ? sent.with : null;
    if (playerText) this.feed.push({ kind: "player", text: playerText, talk });
    const previousScene = this.scene;
    // Les anciennes options disparaissent dès qu'on agit.
    if (this.scene) this.scene = { ...this.scene, choices: [], pivot: null, hotspots: [] };

    let chunkStart = 0;
    let finished = false;
    try {
      await openStream(`/sessions/${this.id}${path}`, body, {
        narration: (d: { text?: string }) => {
          chunkStart = this.live.length;
          this.live += d.text ?? "";
        },
        roll: (r: RollResult) => {
          // Jet consommé par ce tour : déjà affiché s'il vient d'être lancé ici.
          const last = this.feed.at(-1);
          if (!(last?.kind === "roll")) this.feed.push({ kind: "roll", roll: r, talk });
        },
        state_patch: (p: { souffle?: number; pending_roll?: RollRequest; skills?: SkillEntry[]; facts?: string[] }) => {
          if (typeof p.souffle === "number") this.souffle = p.souffle;
          if (p.pending_roll) this.pendingRoll = p.pending_roll;
          if (Array.isArray(p.skills)) this.skills = p.skills;
          if (Array.isArray(p.facts)) this.facts = p.facts;
        },
        scene: (s: SceneView) => {
          // Les options arrivent aussi en puces dans le dernier morceau de
          // narration (ancien front) : l'écran de scène les veut en boutons.
          if (s.choices?.some((g) => g.options.length) || s.pivot?.options.length) this.live = this.live.slice(0, chunkStart);
          this.scene = s;
        },
        done: () => {
          finished = true;
        },
        error: (e: { error?: string; status?: number | null; reason?: string }) => {
          this.error = withReason(new ApiError(e.error ?? "generation_failed", 500).message, e);
        },
        journal: (j: Journal) => {
          this.journal = j;
        },
        scene_break: () => {
          this.sceneBreak = true;
        },
        act_closing: () => {
          this.closingAct = true;
        },
        act_closed: () => {
          this.closingAct = false;
        },
        act_close_failed: () => {
          this.closingAct = false;
        },
      });
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    } finally {
      const text = cleanNarration(this.live).trim();
      if (text) this.feed.push({ kind: "gm", text, talk });
      // Rien n'a été narré : le tour n'a pas eu lieu, l'action se rejoue.
      else if (playerText && this.feed.at(-1)?.kind === "player") this.feed.pop();
      this.live = "";
      this.busy = false;
      this.closingAct = false;
      if (!finished && !this.error) this.error = "Le flux du narrateur s'est coupé avant la fin du tour. Relancez votre action.";
      // Tour raté : on rend les options d'avant pour rejouer.
      if (this.error && this.scene && !this.scene.choices.length && !this.scene.pivot) this.scene = previousScene;
      if (this.state && this.state.status === "setup" && finished) this.state = { ...this.state, status: "playing" };
    }
  }
}

/**
 * Le motif technique d'un échec, en petit après le message : sans lui, une clé
 * absente, un quota dépassé et une requête refusée se ressemblent tous.
 */
export function withReason(message: string, e: { status?: number | null; reason?: string }): string {
  const reason = (e.reason ?? "").trim();
  if (!reason && !e.status) return message;
  const detail = [e.status ? String(e.status) : "", reason.slice(0, 160)].filter(Boolean).join(" · ");
  return `${message} (${detail})`;
}
