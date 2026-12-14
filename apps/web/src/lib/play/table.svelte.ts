// Partie à plusieurs dans le nouveau front (multi M1). Même état que le solo
// (Game), mais un seul canal pour recevoir le tour : le socket de la table.
// Agir ne fait que DÉPOSER une action (réponse 202) ; la narration, les jets,
// la scène et la fin de tour arrivent par le socket, pour tout le monde de la
// même façon. Il n'y a plus de « chemin de l'auteur » qui puisse diverger.

import {
  ApiError,
  forceTableTurn,
  getSessionState,
  rollDice,
  submitTableSetup,
  submitTableTurn,
  type Journal,
  type RollRequest,
  type RollResult,
  type SceneView,
  type SessionState,
  type SkillEntry,
  type TableCharacterState,
  type TableTurnAck,
} from "../api";
import { Game, ROLL_ANIMATION_MS } from "./game.svelte";
import { TableSocket } from "./table-socket";
import { cleanNarration } from "./text";

export interface TurnMode {
  value: "simultaneous" | "sequential" | string;
  /** Noms, dans l'ordre de jeu. */
  order: string[];
  /** Clés d'état, dans le même ordre. */
  order_ids?: string[];
}

export class GameTable extends Game {
  /** Clé d'état de MON personnage ; null tant que je ne suis pas assis. */
  me = $state<string | null>(null);
  role = $state<"host" | "player">("player");
  /** État de chaque personnage de la table. */
  characters = $state<Record<string, TableCharacterState>>({});
  /** Personnages dont l'action attend la résolution du tour. */
  submitted = $state<string[]>([]);
  /** Noms de ceux qu'on attend encore (régime simultané). */
  awaiting = $state<string[]>([]);
  /** Celui qui a la main (régime séquentiel). */
  turnOf = $state<{ name: string; character_id: string | null } | null>(null);
  turnMode = $state<TurnMode>({ value: "simultaneous", order: [] });
  /** Utilisateurs connectés en ce moment. */
  present = $state<string[]>([]);
  /** Le socket est ouvert. */
  connected = $state(false);
  /** Mon action est posée et attend les autres (ou la fin d'une narration). */
  waiting = $state<TableTurnAck | null>(null);

  private socket: TableSocket | null = null;
  /** Début du dernier morceau de narration (les options en puces y arrivent). */
  private chunkStart = 0;

  get isHost(): boolean {
    return this.role === "host";
  }

  /** Charge l'état, puis ouvre le socket là où l'état s'arrête. */
  override async load(): Promise<void> {
    await super.load();
    if (this.state) this.connect();
  }

  connect(): void {
    this.socket?.close();
    this.socket = new TableSocket(this.id, {
      cursor: this.state?.cursor ?? null,
      onEvent: (event, data) => this.onEvent(event, data),
      onStatus: (open) => (this.connected = open),
    });
    this.socket.open();
  }

  disconnect(): void {
    this.socket?.close();
    this.socket = null;
    this.connected = false;
  }

  override applyState(state: SessionState): void {
    super.applyState(state);
    if (state.me) {
      this.me = state.me.character_id;
      this.role = state.me.role;
    }
    this.characters = state.characters ?? {};
    this.submitted = state.submitted ?? [];
    this.busy = Boolean(state.resolving);
    // Les champs de tête de /state sont ceux du personnage de la session
    // (l'hôte) : chacun lit le sien dans `characters`.
    this.applyMine();
    if (this.scene) this.scene = this.mineOnly(this.scene);
  }

  /** Recopie MON état dans les champs que l'écran de scène lit. */
  private applyMine(): void {
    const mine = this.me ? this.characters[this.me] : undefined;
    if (!mine) return;
    this.souffle = mine.souffle;
    this.skills = mine.skills ?? [];
    this.pendingRoll = mine.pending_roll;
  }

  /** Ne garde que MES options (et celles qui valent pour tous). */
  private mineOnly(scene: SceneView): SceneView {
    return {
      ...scene,
      choices: scene.choices.filter((g) => !g.character_id || g.character_id === this.me),
    };
  }

  // ── Gestes du joueur : ils déposent, le socket raconte ────────────────

  override async setup(answers: string[]): Promise<void> {
    await this.deposit(() => submitTableSetup(this.id, answers), null);
  }

  override act(text: string): Promise<void> {
    return this.deposit(() => submitTableTurn(this.id, { player_input: text }), text);
  }

  /** L'hôte fait partir le tour sans attendre les retardataires. */
  resolveNow(): Promise<void> {
    return this.deposit(() => forceTableTurn(this.id), null);
  }

  override async roll(): Promise<void> {
    if (this.busy || this.rolling) return;
    this.error = null;
    try {
      const result = await rollDice(this.id);
      this.pendingRoll = null;
      this.rolling = result;
      await new Promise((r) => setTimeout(r, ROLL_ANIMATION_MS));
      this.feed.push({ kind: "roll", roll: result });
      this.rolling = null;
      // La suite de MON jet : le serveur la raconte sans attendre la table.
      await this.deposit(() => submitTableTurn(this.id, { player_input: "" }), null);
    } catch (err) {
      this.rolling = null;
      if (err instanceof ApiError && err.code === "roll_already_pending") {
        this.pendingRoll = null;
        await this.deposit(() => submitTableTurn(this.id, { player_input: "" }), null);
        return;
      }
      this.error = err instanceof Error ? err.message : String(err);
    }
  }

  private async deposit(send: () => Promise<TableTurnAck>, playerText: string | null): Promise<void> {
    if (this.busy) return;
    this.error = null;
    this.lastAction = playerText;
    try {
      const ack = await send();
      if (playerText) this.feed.push({ kind: "player", text: playerText });
      // Les anciennes options disparaissent dès qu'on a agi.
      if (this.scene) this.scene = { ...this.scene, choices: [] };
      this.waiting = ack.status === "resolving" ? null : ack;
      if (ack.awaiting) this.awaiting = ack.awaiting;
    } catch (err) {
      if (err instanceof ApiError && err.code === "not_your_turn") {
        const body = err.body as { awaiting?: string; awaiting_id?: string } | undefined;
        if (body?.awaiting) this.turnOf = { name: body.awaiting, character_id: body.awaiting_id ?? null };
      }
      this.error = err instanceof Error ? err.message : String(err);
    }
  }

  // ── Le fil de la table ────────────────────────────────────────────────

  private onEvent(event: string, data: any): void {
    switch (event) {
      case "state":
        // Arrivée ou retour sans fil recousable : l'état complet fait foi.
        this.live = "";
        this.applyState(data as SessionState);
        break;
      case "presence":
        this.present = ((data.members ?? []) as Array<{ user_id: string }>).map((m) => m.user_id);
        break;
      case "member_joined":
      case "member_left":
      case "member_seated":
        // La composition change : l'état (sièges, personnages) se relit.
        void this.refresh();
        break;
      case "turn_waiting":
        this.submitted = data.submitted ?? [];
        this.awaiting = data.awaiting ?? [];
        if (data.failed) this.busy = false;
        break;
      case "turn_locked":
        this.submitted = [];
        this.awaiting = [];
        this.waiting = null;
        break;
      case "turn_resolving":
        this.busy = true;
        this.live = "";
        this.chunkStart = 0;
        this.waiting = null;
        if (this.scene) this.scene = { ...this.scene, choices: [], hotspots: [] };
        break;
      case "narration":
        this.chunkStart = this.live.length;
        this.live += (data as { text?: string }).text ?? "";
        break;
      case "roll": {
        const r = data as RollResult & { character_id?: string };
        // Mon propre jet est déjà au récit (animé ici même) : le serveur le
        // rediffuse en tête du tour qui le raconte.
        if (r.character_id === this.me || this.feed.at(-1)?.kind === "roll") break;
        this.feed.push({ kind: "roll", roll: r });
        break;
      }
      case "state_patch":
        this.onPatch(data);
        break;
      case "scene": {
        const s = data as SceneView;
        // Les options arrivent aussi en puces dans le dernier morceau de
        // narration (pour l'ancien front) : l'écran les veut en boutons.
        if (s.choices?.some((g) => g.options.length)) this.live = this.live.slice(0, this.chunkStart);
        this.scene = this.mineOnly(s);
        break;
      }
      case "journal":
        this.journal = data as Journal;
        break;
      case "turn_mode_changed":
        this.turnMode = data as TurnMode;
        break;
      case "awaiting_player":
        this.turnOf = data as { name: string; character_id: string | null };
        break;
      case "done": {
        this.flushLive();
        this.busy = false;
        this.submitted = [];
        this.awaiting = [];
        if (this.state && this.state.status === "setup") this.state = { ...this.state, status: "playing" };
        if (this.state) this.state = { ...this.state, turn_count: (data as { turn: number }).turn };
        break;
      }
      case "error":
        this.flushLive();
        this.busy = false;
        this.error = `${new ApiError((data as { error?: string }).error ?? "generation_failed", 500).message} Les actions du tour sont gardées.`;
        break;
      case "act_closing":
        this.closingAct = true;
        break;
      case "act_closed":
      case "act_close_failed":
        this.closingAct = false;
        break;
      case "session_started":
        void this.refresh();
        break;
    }
  }

  private onPatch(p: {
    character_id?: string;
    souffle?: number;
    pending_roll?: RollRequest | null;
    skills?: SkillEntry[];
    facts?: string[];
  }): void {
    if (Array.isArray(p.facts)) this.facts = p.facts;
    if (!p.character_id) return;
    const cs: TableCharacterState = this.characters[p.character_id] ?? {
      souffle: 3,
      skills: [],
      pending_roll: null,
      last_roll: null,
    };
    if (typeof p.souffle === "number") cs.souffle = p.souffle;
    if (Array.isArray(p.skills)) cs.skills = p.skills;
    if ("pending_roll" in p) cs.pending_roll = p.pending_roll ?? null;
    this.characters = { ...this.characters, [p.character_id]: cs };
    if (p.character_id === this.me) this.applyMine();
  }

  /** Verse la narration en cours dans le récit. */
  private flushLive(): void {
    const text = cleanNarration(this.live).trim();
    if (text) this.feed.push({ kind: "gm", text });
    this.live = "";
    this.chunkStart = 0;
  }

  override async refresh(): Promise<void> {
    try {
      const state = await getSessionState(this.id);
      // Une narration en cours garde son texte : l'état ne la contient pas encore.
      const live = this.live;
      this.applyState(state);
      if (state.resolving) this.live = live;
    } catch {
      /* l'état local reste valable */
    }
  }
}
