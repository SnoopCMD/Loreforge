// Mock des appels Anthropic pour les tests.
//
// Depuis la ligne vitest 4 de @cloudflare/vitest-pool-workers, `fetchMock`
// n'existe plus : on stubbe `globalThis.fetch` (le worker principal et ses
// Durable Objects tournent dans le même isolat que les tests, le stub
// s'applique donc aussi au SDK Anthropic côté worker et côté DO).
// Tout autre trafic sortant est interdit, comme l'ancien disableNetConnect.

const ANTHROPIC_ORIGIN = "https://api.anthropic.com";

const queue: Array<(isStream: boolean) => Response> = [];
let installed = false;

/** Corps de la dernière requête Anthropic, déjà parsé. */
export interface AnthropicRequest {
  system?: unknown;
  messages?: Array<{ role: string; content: unknown }>;
  [key: string]: unknown;
}

let lastRequest: AnthropicRequest | null = null;
let unmockedCalls = 0;

/** Appels Anthropic partis sans réponse mockée (servis en erreur 400). */
export function unmockedAnthropicCalls(): number {
  return unmockedCalls;
}

/** Reconnaît l'appel « inventaire de départ » à son prompt système. */
const STARTING_ITEMS_MARKER = "Liste les OBJETS CONCRETS";

const startingItemsQueue: string[] = [];

/** Réponse de l'appel « inventaire de départ » (JSON brut). */
export function mockStartingItems(items: Array<{ name: string; note: string }>): void {
  startingItemsQueue.push(JSON.stringify({ items }));
}

export function installAnthropicMock(): void {
  if (installed) return;
  installed = true;
  const original = globalThis.fetch;
  globalThis.fetch = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.startsWith(ANTHROPIC_ORIGIN)) {
      // L'inventaire de départ (R4) part dès qu'une partie a une fiche : un sac
      // vide par défaut, sans consommer la file des tests qui ne s'y
      // intéressent pas. Un test qui le veut met en file une réponse taguée.
      if (typeof init?.body === "string" && init.body.includes(STARTING_ITEMS_MARKER)) {
        const items = startingItemsQueue.shift() ?? '{"items":[]}';
        return new Response(
          JSON.stringify({
            id: "msg_items",
            type: "message",
            role: "assistant",
            model: "claude-haiku-5-5",
            content: [{ type: "text", text: items }],
            stop_reason: "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          }),
          { headers: { "content-type": "application/json" } },
        );
      }
      const next = queue.shift();
      if (!next) {
        // Un appel imprévu (typiquement la relance best-effort de fin de
        // tour) reçoit une vraie erreur d'API, non rejouable. Lever ici
        // produisait, selon le timing, un rejet non géré dans le SDK : la
        // CI tombait au hasard sur des tests pourtant verts.
        unmockedCalls++;
        return new Response(
          JSON.stringify({
            type: "error",
            error: { type: "invalid_request_error", message: `appel Anthropic non mocké : ${url}` },
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      }
      // Le SDK envoie "stream": true pour messages.stream — le mock sert
      // alors du SSE, sinon du JSON, quel que soit le mock* utilisé.
      let isStream = false;
      try {
        if (typeof init?.body === "string") {
          // Capturé ICI, une fois parsé : vérifier la sortie du MJ ne dit rien
          // de ce qu'il a REÇU — et c'est exactement là que le multi cassait,
          // sans qu'aucun test n'échoue.
          lastRequest = JSON.parse(init.body) as AnthropicRequest;
          isStream = (lastRequest as { stream?: boolean }).stream === true;
        }
      } catch {
        /* body non-JSON */
      }
      return next(isStream);
    }
    if (/^https?:\/\//.test(url)) {
      throw new Error(`trafic réseau inattendu dans les tests : ${url}`);
    }
    return original(input as RequestInfo, init);
  }) as typeof fetch;
}

/** Dernière requête envoyée au modèle (null si aucune). */
export function lastAnthropicRequest(): AnthropicRequest | null {
  return lastRequest;
}

/**
 * Tout le texte parti au modèle sur la dernière requête : prompt système ET
 * messages, aplatis. De quoi affirmer ce que le MJ a sous les yeux.
 */
export function lastAnthropicPrompt(): string {
  const req = lastRequest;
  if (!req) return "";
  const flat = (content: unknown): string => {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      return content
        .map((block) =>
          block !== null && typeof block === "object" && "text" in block
            ? String((block as { text: unknown }).text)
            : "",
        )
        .join("\n");
    }
    return "";
  };
  return [
    flat(req.system),
    ...(req.messages ?? []).map((m) => flat(m.content)),
  ].join("\n");
}

/** À appeler en afterEach : vérifie que tous les mocks ont été consommés. */
export function assertAnthropicMockConsumed(): void {
  if (queue.length > 0) {
    queue.length = 0;
    throw new Error("des réponses Anthropic mockées n'ont pas été consommées");
  }
}

/** Prochain appel : `text` en une réponse — JSON ou SSE selon la requête. */
export function mockAnthropicText(text: string): void {
  queue.push((isStream) =>
    isStream
      ? sseResponse([text])
      : new Response(
          JSON.stringify({
            id: "msg_test",
            type: "message",
            role: "assistant",
            model: "claude-sonnet-5",
            content: [{ type: "text", text }],
            stop_reason: "end_turn",
            stop_sequence: null,
            usage: { input_tokens: 500, output_tokens: 120 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
  );
}

/**
 * Prochain appel : une erreur du fournisseur (clé invalide, quota, panne).
 * Le SDK ne retente ni sur 400 ni sur 401 — un seul mock suffit pour ceux-là.
 */
export function mockAnthropicError(status: number, message: string): void {
  queue.push(
    () =>
      new Response(
        JSON.stringify({
          type: "error",
          error: { type: "authentication_error", message },
        }),
        { status, headers: { "content-type": "application/json" } },
      ),
  );
}

/** Prochaine réponse streamée : chaque delta devient un text_delta SSE. */
export function mockAnthropicStream(deltas: string[]): void {
  queue.push(() => sseResponse(deltas));
}

function sseResponse(deltas: string[]): Response {
  const ev = (type: string, data: unknown) =>
    `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  const body =
    ev("message_start", {
      type: "message_start",
      message: {
        id: "msg_stream",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 500, output_tokens: 1 },
      },
    }) +
    ev("content_block_start", {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    }) +
    deltas
      .map((text) =>
        ev("content_block_delta", {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text },
        }),
      )
      .join("") +
    ev("content_block_stop", { type: "content_block_stop", index: 0 }) +
    ev("message_delta", {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 42 },
    }) +
    ev("message_stop", { type: "message_stop" });

  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

/**
 * Prochaine réponse streamée façon MJ v2 : la narration en text_delta, puis
 * l'appel scene_update en fragments input_json_delta (stop_reason tool_use).
 */
export function mockAnthropicScene(
  deltas: string[],
  scene: unknown,
  /** raw : JSON brut à streamer tel quel (ex. tronqué par le plafond). */
  opts: { id?: string; chunks?: number; raw?: string } = {},
): void {
  queue.push(() => sceneSseResponse(deltas, opts.raw ?? JSON.stringify(scene), opts.id ?? "toolu_test", opts.chunks ?? 3));
}

/**
 * Comme mockAnthropicScene, mais le flux marque une PAUSE après la narration :
 * le modèle réfléchit (ou écrit la scène, jamais relayée au client) avant
 * scene_update. C'est dans ce silence que le client coupait le tour.
 */
export function mockAnthropicSceneWithPause(deltas: string[], scene: unknown, pauseMs: number): void {
  queue.push(() => {
    const full = sceneSseResponse(deltas, JSON.stringify(scene), "toolu_pause", 3);
    return new Response(
      new ReadableStream({
        async start(controller) {
          const text = await full.text();
          // Coupure juste avant le bloc d'outil.
          const cut = text.indexOf("event: content_block_stop");
          const enc = new TextEncoder();
          controller.enqueue(enc.encode(text.slice(0, cut)));
          await new Promise((r) => setTimeout(r, pauseMs));
          controller.enqueue(enc.encode(text.slice(cut)));
          controller.close();
        },
      }),
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  });
}

function sceneSseResponse(deltas: string[], json: string, id: string, chunks: number): Response {
  const ev = (type: string, data: unknown) =>
    `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  const size = Math.ceil(json.length / chunks);
  const parts: string[] = [];
  for (let i = 0; i < json.length; i += size) parts.push(json.slice(i, i + size));
  const body =
    ev("message_start", {
      type: "message_start",
      message: {
        id: "msg_scene",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 500, output_tokens: 1 },
      },
    }) +
    ev("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }) +
    deltas
      .map((text) =>
        ev("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }),
      )
      .join("") +
    ev("content_block_stop", { type: "content_block_stop", index: 0 }) +
    ev("content_block_start", {
      type: "content_block_start",
      index: 1,
      content_block: { type: "tool_use", id, name: "scene_update", input: {} },
    }) +
    parts
      .map((partial_json) =>
        ev("content_block_delta", {
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json },
        }),
      )
      .join("") +
    ev("content_block_stop", { type: "content_block_stop", index: 1 }) +
    ev("message_delta", {
      type: "message_delta",
      delta: { stop_reason: "tool_use", stop_sequence: null },
      usage: { output_tokens: 300 },
    }) +
    ev("message_stop", { type: "message_stop" });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}
