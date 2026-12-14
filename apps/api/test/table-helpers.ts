// Outils communs aux tests de table (multi M1). À une table, un tour ne
// répond plus en SSE : la requête rend 202 et la narration part par
// WebSocket. Les tests attendent donc la fin du tour côté serveur avant de
// lire l'état ou de passer au mock suivant.

import { SELF } from "cloudflare:test";

const BASE = "http://loreforge.test";

interface TableState {
  resolving?: boolean;
  turn_count: number;
  log: Array<{ role: string; text: string; narration?: string }>;
}

async function state(cookie: string, sessionId: string): Promise<TableState> {
  const res = await SELF.fetch(`${BASE}/api/sessions/${sessionId}/state`, {
    headers: { cookie },
  });
  return (await res.json()) as TableState;
}

/**
 * Attend qu'aucune narration ne tienne plus la table, et rend l'état. Lit la
 * réponse au passage : un 202 « resolving » n'a rien d'autre à dire.
 */
export async function finDuTour(
  cookie: string,
  sessionId: string,
  res?: Response,
  timeoutMs = 4000,
): Promise<TableState> {
  if (res) await res.text();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const s = await state(cookie, sessionId);
    if (!s.resolving) return s;
    if (Date.now() > deadline) throw new Error("le tour de table ne se termine pas");
    await new Promise((r) => setTimeout(r, 15));
  }
}

/** Dernière narration du MJ, telle que l'histoire la garde. */
export async function derniereNarration(
  cookie: string,
  sessionId: string,
  res?: Response,
): Promise<string> {
  const s = await finDuTour(cookie, sessionId, res);
  const gm = s.log.filter((t) => t.role === "gm");
  return gm.at(-1)?.text ?? "";
}
