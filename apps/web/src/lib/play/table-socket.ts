// Socket d'une table (multi M1) : le seul canal par lequel une partie à
// plusieurs reçoit son tour, auteur de l'action compris. Aucun accès au DOM
// en dehors du réveil sur retour d'onglet : le module reste portable.
//
// Contrat serveur : chaque message est { event, data, seq, epoch }. Le client
// garde le plus grand numéro vu (le curseur) et le redonne à la reconnexion
// (?since=époque:numéro) : il reçoit alors la suite du fil, précédée d'un
// event `resumed`. Si le fil ne peut pas être recousu (DO évincé, trop
// ancien), il reçoit un `state` complet à la place.

import type { TableCursor } from "../api";

export type TableEventHandler = (event: string, data: any) => void;

export interface TableSocketOptions {
  /** Chaque event reçu, dans l'ordre du fil. */
  onEvent: TableEventHandler;
  /** Le socket vient de s'ouvrir (true) ou de tomber (false). */
  onStatus?: (open: boolean) => void;
  /** Curseur de départ, tiré de /state : rien de ce qu'il couvre n'est rejoué. */
  cursor?: TableCursor | null;
}

/** Battement : un socket muet plus longtemps que ça est réputé mort. */
const PING_MS = 25_000;
const SILENCE_MS = 60_000;
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000, 15000];

/** Events à un seul destinataire qui ne disent rien de la position dans le fil. */
const OFF_THREAD = new Set(["resumed", "pong"]);

export class TableSocket {
  private ws: WebSocket | null = null;
  private cursor: TableCursor | null;
  private attempt = 0;
  private closed = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastMessage = 0;
  private readonly onVisible = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") this.wake();
  };

  constructor(
    private readonly sessionId: string,
    private readonly opts: TableSocketOptions,
  ) {
    this.cursor = opts.cursor ?? null;
  }

  /** Curseur courant : le plus grand numéro du fil vu jusqu'ici. */
  get position(): TableCursor | null {
    return this.cursor;
  }

  open(): void {
    this.closed = false;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisible);
    }
    this.connect();
  }

  close(): void {
    this.closed = true;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.onVisible);
    }
    this.clearTimers();
    this.ws?.close(1000, "fermé");
    this.ws = null;
  }

  /** Reconnexion immédiate (retour d'onglet, réseau revenu), si le socket est tombé. */
  wake(): void {
    if (this.closed) return;
    const state = this.ws?.readyState;
    if (state === WebSocket.OPEN || state === WebSocket.CONNECTING) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.attempt = 0;
    this.connect();
  }

  private url(): string {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const since = this.cursor ? `?since=${encodeURIComponent(`${this.cursor.epoch}:${this.cursor.seq}`)}` : "";
    return `${proto}//${location.host}/api/sessions/${this.sessionId}/ws${since}`;
  }

  private connect(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url());
    } catch {
      this.scheduleRetry();
      return;
    }
    this.ws = ws;
    ws.addEventListener("open", () => {
      this.attempt = 0;
      this.lastMessage = Date.now();
      this.startPing();
      this.opts.onStatus?.(true);
    });
    ws.addEventListener("message", (e) => {
      this.lastMessage = Date.now();
      let msg: { event?: string; data?: unknown; seq?: number; epoch?: string };
      try {
        msg = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (!msg.event) return;
      this.advance(msg.event, msg.seq, msg.epoch);
      this.opts.onEvent(msg.event, msg.data ?? {});
    });
    const gone = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      this.opts.onStatus?.(false);
      this.scheduleRetry();
    };
    ws.addEventListener("close", gone);
    ws.addEventListener("error", gone);
  }

  /**
   * Le curseur ne recule jamais : après un `state`, le serveur rejoue le tour
   * en cours (numéros plus petits que l'état) ; ils sont affichés, mais une
   * reconnexion ne doit pas les redemander.
   */
  private advance(event: string, seq: unknown, epoch: unknown): void {
    if (OFF_THREAD.has(event) || typeof seq !== "number" || typeof epoch !== "string") return;
    // Un état complet, ou une autre époque : le fil repart de là.
    if (event === "state" || !this.cursor || this.cursor.epoch !== epoch) {
      this.cursor = { epoch, seq };
      return;
    }
    if (seq > this.cursor.seq) this.cursor = { epoch, seq };
  }

  private startPing(): void {
    this.clearTimers();
    this.pingTimer = setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      // Un socket que le réseau a lâché sans le dire ne se ferme jamais tout seul.
      if (Date.now() - this.lastMessage > SILENCE_MS) {
        ws.close(4000, "silence");
        return;
      }
      try {
        ws.send(JSON.stringify({ type: "ping" }));
      } catch {
        /* le close suivra */
      }
    }, PING_MS);
  }

  private scheduleRetry(): void {
    if (this.closed || this.retryTimer) return;
    const delay = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)];
    this.attempt++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.closed) this.connect();
    }, delay);
  }

  private clearTimers(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }
}
