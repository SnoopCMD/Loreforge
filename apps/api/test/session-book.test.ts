// Livre de la partie : chapitres découpés à part des actes, écrits en roman
// depuis les tours d'origine, et découpage proposé par le MJ après coup.

import { env, runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicRequest,
  mockAnthropicStream,
  mockAnthropicText,
} from "./anthropic-mock";
import { normalizePlan } from "../src/sessions/book";
import { buildChapterMessage } from "../src/sessions/prompt";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

const turnKey = (i: number) => `turn:${String(i).padStart(6, "0")}`;

function stubFor(id: string) {
  return env.GAME_SESSIONS.get(env.GAME_SESSIONS.idFromString(id));
}

/** Remplace l'historique par `count` tours de jeu (2 entrées chacun). */
async function seedTurns(id: string, count: number): Promise<void> {
  await runInDurableObject(stubFor(id), async (_instance, state) => {
    for (const key of (await state.storage.list({ prefix: "turn:" })).keys()) {
      await state.storage.delete(key);
    }
    for (let t = 0; t < count; t++) {
      await state.storage.put(turnKey(t * 2), { role: "user", text: `saisie ${t}` });
      await state.storage.put(turnKey(t * 2 + 1), {
        role: "assistant",
        text: `narration ${t}\n\n- option affichée`,
        model_text: `narration ${t}`,
      });
    }
    await state.storage.put("turn_count_stored", count * 2);
  });
}

function send(cookie: string, method: string, path: string, body?: unknown) {
  return SELF.fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

interface Book {
  chapters: Array<{
    chapter_index: number;
    title: string;
    turn_start: number;
    turn_end: number;
    text_md: string | null;
  }>;
  total: number;
  open_start: number;
}

// ── Fixture : session réelle (pour la clôture, qui écrit en D1) ───────────

async function login(email: string): Promise<string> {
  const res = await SELF.fetch(`${BASE}/api/auth/magic-link`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const { dev_link } = (await res.json()) as { dev_link: string };
  const cb = await SELF.fetch(dev_link, { redirect: "manual" });
  return (cb.headers.get("set-cookie") ?? "").split(";")[0];
}

async function post(
  cookie: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  return SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function get(cookie: string, path: string): Promise<Response> {
  return SELF.fetch(`${BASE}${path}`, { headers: { cookie } });
}

/** Session en cours de jeu (statut 'playing'), scène 1 déjà générée. */
async function playingSession(
  email: string,
): Promise<{ cookie: string; sessionId: string }> {
  const cookie = await login(email);
  const bibleRes = await post(cookie, "/api/bibles", {
    markdown: "# Les Mondes Fêlés\n\nLa magie vient des failles.",
  });
  const { id: bibleId } = (await bibleRes.json()) as { id: string };

  // Pas de richness_scores : la mise en place ne pose aucune question et
  // n'appelle donc pas le tri de pertinence.
  const createRes = await post(cookie, "/api/sessions", {
    bible_id: bibleId,
    format: "campaign",
  });
  const { session_id } = (await createRes.json()) as { session_id: string };

  mockAnthropicStream(["La brume s'ouvre. Que fais-tu ?"]);
  await (await post(cookie, `/api/sessions/${session_id}/setup`, { answers: [] })).text();

  return { cookie, sessionId: session_id };
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe("livre de la partie", () => {
  it("clôt des chapitres à la suite, et refuse une coupe hors de la partie", async () => {
    const { cookie, sessionId } = await playingSession("livre-cut@example.com");
    await seedTurns(sessionId, 5);
    const base = `/api/sessions/${sessionId}/book`;

    let book = (await (await get(cookie, base)).json()) as Book;
    expect(book).toMatchObject({ chapters: [], total: 10, open_start: 0 });

    const first = await send(cookie, "POST", `${base}/cut`, {
      turn_end: 4,
      title: "  Le premier   cours ",
    });
    expect(first.status).toBe(200);
    book = (await first.json()) as Book;
    expect(book.chapters).toEqual([
      expect.objectContaining({ chapter_index: 0, title: "Le premier cours", turn_start: 0, turn_end: 4 }),
    ]);
    expect(book.open_start).toBe(4);

    // Sans borne : jusqu'à maintenant, titre par défaut.
    book = (await (await send(cookie, "POST", `${base}/cut`, {})).json()) as Book;
    expect(book.chapters[1]).toMatchObject({ title: "Chapitre 2", turn_start: 4, turn_end: 10 });
    expect(book.open_start).toBe(10);

    // Rien d'ouvert : plus rien à couper.
    expect((await send(cookie, "POST", `${base}/cut`, {})).status).toBe(400);
    expect((await send(cookie, "POST", `${base}/cut`, { turn_end: 99 })).status).toBe(400);

    // La transcription relit la narration seule, sans les options affichées.
    const { entries } = (await (await get(cookie, `${base}/transcript?start=2&end=4`)).json()) as {
      entries: Array<{ index: number; role: string; text: string }>;
    };
    expect(entries).toEqual([
      { index: 2, role: "user", text: "saisie 1" },
      { index: 3, role: "assistant", text: "narration 1" },
    ]);
  });

  it("écrit un chapitre en flux depuis les tours d'origine, puis le garde", async () => {
    const { cookie, sessionId } = await playingSession("livre-write@example.com");
    await seedTurns(sessionId, 3);
    const base = `/api/sessions/${sessionId}/book`;
    await send(cookie, "POST", `${base}/cut`, { turn_end: 6, title: "La brume" });

    mockAnthropicStream(["Kael entra dans la brume.", "\n\nPuis il se tut."]);
    const res = await send(cookie, "POST", `${base}/chapters/0/write`);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const events = (await res.text())
      .split("\n\n")
      .filter((b) => b.trim() && !b.trimStart().startsWith(":"))
      .map((b) => /^event: (.+)$/m.exec(b)![1]);
    expect(events).toEqual(["text", "text", "done"]);

    // Même préfixe que la narration (outils + système), jamais de scène.
    const request = lastAnthropicRequest()!;
    expect(request.tool_choice).toEqual({ type: "none" });
    const prompt = JSON.stringify(request.messages);
    expect(prompt).toContain("saisie 0");
    expect(prompt).toContain("narration 2");
    expect(prompt).not.toContain("option affichée");
    expect(prompt).toContain("chapitre 1, « La brume »");

    const book = (await (await get(cookie, base)).json()) as Book;
    expect(book.chapters[0].text_md).toBe("Kael entra dans la brume.\n\nPuis il se tut.");

    // Déjà écrit : rendu tel quel, sans nouvelle génération.
    const again = (await (await send(cookie, "POST", `${base}/chapters/0/write`)).json()) as {
      generated: boolean;
    };
    expect(again.generated).toBe(false);

    // Retouche à la main.
    const edited = (await (
      await send(cookie, "PATCH", `${base}/chapters/0`, { title: "La brume d'Ostre", text_md: "Autre texte." })
    ).json()) as Book;
    expect(edited.chapters[0]).toMatchObject({ title: "La brume d'Ostre", text_md: "Autre texte." });
  });

  it("le MJ propose un découpage, et un redécoupage garde les textes inchangés", async () => {
    const { cookie, sessionId } = await playingSession("livre-plan@example.com");
    await seedTurns(sessionId, 6);
    const base = `/api/sessions/${sessionId}/book`;

    mockAnthropicText(
      JSON.stringify({
        chapters: [
          { end_after: 5, title: "Le premier cours" },
          // Coupe après le joueur : glisse à la réponse du MJ.
          { end_after: 8, title: "La cour" },
        ],
      }),
    );
    const plan = (await (await send(cookie, "POST", `${base}/propose`)).json()) as {
      from: number;
      chapters: Array<{ turn_end: number; title: string }>;
    };
    expect(plan.from).toBe(0);
    expect(plan.chapters).toEqual([
      { turn_start: 0, turn_end: 6, title: "Le premier cours" },
      { turn_start: 6, turn_end: 10, title: "La cour" },
    ]);

    let book = (await (
      await send(cookie, "PUT", `${base}/cuts`, { chapters: plan.chapters })
    ).json()) as Book;
    expect(book.chapters.map((c) => c.turn_end)).toEqual([6, 10]);
    await send(cookie, "PATCH", `${base}/chapters/0`, { text_md: "Texte du cours." });

    // Le second chapitre est redécoupé ; le premier garde son texte.
    book = (await (
      await send(cookie, "PUT", `${base}/cuts`, {
        chapters: [{ turn_end: 6 }, { turn_end: 8, title: "Le couloir" }, { turn_end: 12 }],
      })
    ).json()) as Book;
    expect(book.chapters.map((c) => [c.title, c.turn_start, c.turn_end, c.text_md])).toEqual([
      ["Le premier cours", 0, 6, "Texte du cours."],
      ["Le couloir", 6, 8, null],
      ["Chapitre 3", 8, 12, null],
    ]);

    expect(
      (await send(cookie, "PUT", `${base}/cuts`, { chapters: [{ turn_end: 6 }, { turn_end: 4 }] })).status,
    ).toBe(400);

    // Supprimer la session emporte le livre.
    expect((await send(cookie, "DELETE", `/api/sessions/${sessionId}`)).status).toBe(200);
    const left = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM session_chapters WHERE session_id = ?`,
    )
      .bind(sessionId)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("partage : lien public des seuls chapitres écrits, révocable, purgé avec l'univers", async () => {
    const { cookie, sessionId } = await playingSession("livre-share@example.com");
    await seedTurns(sessionId, 4);
    const base = `/api/sessions/${sessionId}/book`;
    await send(cookie, "PUT", `${base}/cuts`, {
      chapters: [{ turn_end: 4, title: "Le premier cours" }, { turn_end: 8 }],
    });
    await send(cookie, "PATCH", `${base}/chapters/0`, { text_md: "Texte du cours." });

    expect(await (await get(cookie, `${base}/share`)).json()).toEqual({ token: null });
    const { token } = (await (await send(cookie, "POST", `${base}/share`)).json()) as { token: string };
    expect(token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    // Idempotent : le même lien revient.
    expect(await (await send(cookie, "POST", `${base}/share`)).json()).toEqual({ token });

    // Sans cookie : lisible, et seulement ce qui est écrit.
    const pub = await SELF.fetch(`${BASE}/api/books/${token}`);
    expect(pub.status).toBe(200);
    const book = (await pub.json()) as { title: string; chapters: Array<{ title: string; text_md: string }> };
    expect(book.title).toBe("Les Mondes Fêlés");
    expect(book.chapters).toEqual([{ chapter_index: 0, title: "Le premier cours", text_md: "Texte du cours." }]);
    expect(JSON.stringify(book)).not.toContain("saisie");

    await send(cookie, "DELETE", `${base}/share`);
    expect((await SELF.fetch(`${BASE}/api/books/${token}`)).status).toBe(404);
    expect((await SELF.fetch(`${BASE}/api/books/pas-un-jeton`)).status).toBe(404);

    // Supprimer l'univers emporte la partie, son livre et son lien.
    await send(cookie, "POST", `${base}/share`);
    const { bible_id } = (await (await get(cookie, `/api/sessions/${sessionId}/state`)).json()) as {
      bible_id: string;
    };
    expect((await send(cookie, "DELETE", `/api/bibles/${bible_id}`)).status).toBe(200);
    const left = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM session_chapters WHERE session_id = ?1)
            + (SELECT COUNT(*) FROM book_shares WHERE session_id = ?1) AS n`,
    )
      .bind(sessionId)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("la commande d'écriture fixe une longueur au moins égale à la source", () => {
    const entries = [
      { index: 0, role: "user" as const, text: "un deux trois" },
      { index: 1, role: "assistant" as const, text: Array(500).fill("mot").join(" ") },
    ];
    const prompt = buildChapterMessage({ number: 1, title: "T", characterName: null, entries, previousTail: null });
    expect(prompt).toContain("environ 600 mots, jamais moins de 500");
  });

  it("normalizePlan ignore les coupes à rebours ou hors plage", () => {
    const entries = [0, 1, 2, 3].map((index) => ({
      index,
      role: (index % 2 ? "assistant" : "user") as "user" | "assistant",
      text: "x",
    }));
    expect(
      normalizePlan(
        [
          { end_after: 3, title: "B" },
          { end_after: 1, title: "A" },
          { end_after: 1, title: "doublon" },
          { end_after: -4, title: "avant" },
        ],
        entries,
        0,
        4,
      ),
    ).toEqual([
      { turn_start: 0, turn_end: 2, title: "A" },
      { turn_start: 2, turn_end: 4, title: "B" },
    ]);
  });
});
