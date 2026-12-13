// Flux d'events du narrateur (POST + text/event-stream). Même contrat que
// l'ancien front (public/transport.js) : un event inconnu est ignoré, un
// silence de plus de 20 s coupe le flux, et une réponse JSON d'erreur dit que
// rien n'a commencé côté serveur.

import { ApiError } from "../api";

/** Au-delà, le flux est réputé figé (le serveur envoie un signe de vie toutes les 5 s). */
export const IDLE_TIMEOUT_MS = 20_000;

export type StreamHandlers = Record<string, (data: any) => void>;

/** Découpe un texte SSE en events ; garde le reste incomplet pour le chunk suivant. */
export function createSseParser(onEvent: (event: string, data: unknown) => void) {
  let buf = "";
  return {
    push(text: string) {
      buf += text;
      let idx: number;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let event = "message";
        let data = "";
        for (const line of frame.split("\n")) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data += line.slice(5).trim();
        }
        let parsed: unknown = {};
        try {
          parsed = data ? JSON.parse(data) : {};
        } catch {
          continue;
        }
        onEvent(event, parsed);
      }
    },
  };
}

/** Erreur en plein flux : le tour n'a pas été validé, on peut le rejouer. */
export class StreamInterrupted extends Error {
  constructor() {
    super("Le narrateur ne répond plus. Relancez votre action.");
  }
}

export async function openStream(path: string, body: unknown, handlers: StreamHandlers): Promise<void> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      controller.abort();
    }, IDLE_TIMEOUT_MS);
  };

  let res: Response;
  try {
    res = await fetch("/api" + path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError("network", 0);
  }

  if (!res.ok || !(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    let code = `http_${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload.error) code = payload.error;
    } catch {
      /* corps non-JSON */
    }
    throw new ApiError(code, res.status);
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser((event, data) => handlers[event]?.(data));
  arm();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      parser.push(decoder.decode(value, { stream: true }));
    }
  } catch {
    throw new StreamInterrupted();
  } finally {
    clearTimeout(timer);
  }
}
