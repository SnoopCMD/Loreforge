// Multi M1 — un seul canal, des sièges, un fil rattrapable.
//
// Trois défauts de la v1 visés ici :
// - le MJ désignait les personnages par leur nom, et « Yuna » ne retrouvait
//   pas « Yuna Thao » : personne ne recevait ses options ;
// - un jet demandé à quelqu'un qui n'avait pas agi retombait sur l'acteur ;
// - un socket qui revenait (écran verrouillé) perdait ce qu'il avait manqué.

import { SELF } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  assertAnthropicMockConsumed,
  installAnthropicMock,
  lastAnthropicPrompt,
  mockAnthropicError,
  mockAnthropicScene,
  mockAnthropicStream,
} from "./anthropic-mock";
import { finDuTour } from "./table-helpers";
import { assignSeats, resolveSeat, seatScene } from "../src/sessions/seats";
import { normalizeScene } from "../src/sessions/scene";

const BASE = "http://loreforge.test";

beforeAll(() => installAnthropicMock());
afterEach(() => assertAnthropicMockConsumed());

// ── Logique pure ─────────────────────────────────────────────────────────

describe("sièges : attribution et rattachement", () => {
  it("donne un siège à chacun, et ne le change plus jamais", () => {
    const a = assignSeats({}, ["kael", "mira"]);
    expect(a.seats).toEqual({ kael: "J1", mira: "J2" });
    expect(a.changed).toBe(true);
    // Mira part, Théa arrive : J2 reste à Mira (l'historique du MJ en parle).
    const b = assignSeats(a.seats, ["kael", "thea"]);
    expect(b.seats).toEqual({ kael: "J1", mira: "J2", thea: "J3" });
    expect(assignSeats(b.seats, ["kael", "thea"]).changed).toBe(false);
  });

  it("reprend le siège d'un absent quand la table est pleine", () => {
    const pleine = Object.fromEntries(
      ["a", "b", "c", "d", "e", "f", "g", "h"].map((k, i) => [k, `J${i + 1}`]),
    ) as Record<string, "J1">;
    const { seats } = assignSeats(pleine, ["b", "c", "d", "e", "f", "g", "h", "z"]);
    expect(seats.z).toBe("J1");
    expect(seats.a).toBeUndefined();
  });

  const roster = [
    { key: "yuna", seat: "J1" as const, name: "Yuna Thao" },
    { key: "yumi", seat: "J2" as const, name: "Yumi « Croc-Léger » Takahashi" },
  ];

  it("rattache par siège, quelle qu'en soit l'écriture", () => {
    expect(resolveSeat("J2", roster)).toBe("yumi");
    expect(resolveSeat("j1", roster)).toBe("yuna");
    expect(resolveSeat("J1 — Yuna", roster)).toBe("yuna");
  });

  it("n'accepte un nom qu'exact, et jamais un abrégé", () => {
    expect(resolveSeat("Yuna Thao", roster)).toBe("yuna");
    expect(resolveSeat("yuna thao", roster)).toBe("yuna");
    // L'abrégé « Yuna » était la source du bug : mieux vaut rendre la main à
    // l'acteur que deviner.
    expect(resolveSeat("Yuna", roster)).toBeNull();
    expect(resolveSeat("J5", roster)).toBeNull();
    expect(resolveSeat("", roster)).toBeNull();
  });

  it("traduit la scène en noms et en ids pour les joueurs", () => {
    const shown = seatScene(
      normalizeScene({
        choices: [
          { character: "J1", options: ["J'avance", "Je recule"] },
          { character: "J9", options: ["A", "B"] },
        ],
        roll: [],
        patch: {},
      }),
      roster,
    );
    expect(shown.choices[0]).toMatchObject({ character: "Yuna Thao", character_id: "yuna" });
    // Siège inconnu : le groupe n'est donné à personne en particulier.
    expect(shown.choices[1]).toMatchObject({ character: null, character_id: null });
  });
});

// ── Intégration ──────────────────────────────────────────────────────────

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

const post = (cookie: string, path: string, body?: unknown) =>
  SELF.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const put = (cookie: string, path: string, body: unknown) =>
  SELF.fetch(`${BASE}${path}`, {
    method: "PUT",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });

async function character(cookie: string, bibleId: string, name: string): Promise<string> {
  const res = await post(cookie, "/api/characters", {
    bible_id: bibleId,
    name,
    sheet_json: { pouvoir: "marche-faille" },
  });
  return ((await res.json()) as { id: string }).id;
}

/** Table de deux, scène 1 jouée : Kaelen (hôte, J1) et Mira (invitée, J2). */
async function table(prefix: string) {
  const hote = await login(`${prefix}-hote@example.com`);
  const bibleRes = await post(hote, "/api/bibles", {
    markdown: "# Les Mondes Fêlés\n\nLa magie vient des failles.",
  });
  const { id: bibleId } = (await bibleRes.json()) as { id: string };
  const kael = await character(hote, bibleId, "Kaelen Vorr");
  const { session_id } = (await (
    await post(hote, "/api/sessions", {
      bible_id: bibleId,
      character_id: kael,
      format: "campaign",
      mode: "table",
    })
  ).json()) as { session_id: string };
  const { code } = (await (
    await post(hote, `/api/sessions/${session_id}/invite`)
  ).json()) as { code: string };
  const joueur = await login(`${prefix}-joueur@example.com`);
  await post(joueur, "/api/sessions/join", { code });
  const mira = await character(joueur, bibleId, "Mira Sol");
  await put(joueur, `/api/sessions/${session_id}/members/me`, { character_id: mira });
  await post(hote, `/api/sessions/${session_id}/start`);
  mockAnthropicStream(["La brume s'ouvre. Que faites-vous ?"]);
  await finDuTour(
    hote,
    session_id,
    await post(hote, `/api/sessions/${session_id}/setup`, { answers: [] }),
  );
  return { hote, joueur, sessionId: session_id, kael, mira };
}

/** scene_update complet, aux valeurs neutres sauf ce qu'on précise. */
function scene(over: {
  choices?: unknown[];
  roll?: unknown[];
  patch?: Record<string, unknown>;
}) {
  return {
    choices: over.choices ?? [],
    roll: over.roll ?? [],
    patch: {
      souffle: [],
      skills: [],
      facts: [],
      quests: [],
      items: [],
      inventions: [],
      turn_mode: "unchanged",
      turn_order: [],
      scene_break: false,
      ...over.patch,
    },
    location: "",
    present: [],
    hotspots: [],
  };
}

interface WsEvent {
  event: string;
  data: Record<string, unknown>;
  seq: number;
  epoch: string;
}

async function openSocket(cookie: string, sessionId: string, since?: string) {
  const q = since ? `?since=${encodeURIComponent(since)}` : "";
  const res = await SELF.fetch(`${BASE}/api/sessions/${sessionId}/ws${q}`, {
    headers: { cookie, upgrade: "websocket" },
  });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const events: WsEvent[] = [];
  ws.accept();
  ws.addEventListener("message", (e) => events.push(JSON.parse(e.data as string) as WsEvent));
  return {
    ws,
    events,
    async waitFor(event: string, timeoutMs = 3000): Promise<WsEvent> {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const found = events.find((e) => e.event === event);
        if (found) return found;
        if (Date.now() > deadline) {
          throw new Error(`"${event}" jamais reçu (${events.map((e) => e.event).join(", ")})`);
        }
        await new Promise((r) => setTimeout(r, 10));
      }
    },
  };
}

interface TableState {
  seats: Record<string, string>;
  submitted: string[];
  turn_count: number;
  resolving: boolean;
  cursor: { epoch: string; seq: number };
  characters: Record<string, { souffle: number; pending_roll: { reason: string } | null }>;
  scene: { choices: Array<{ character: string | null; character_id: string | null; options: string[] }> } | null;
}

async function etat(cookie: string, sessionId: string): Promise<TableState> {
  return (await (
    await SELF.fetch(`${BASE}/api/sessions/${sessionId}/state`, { headers: { cookie } })
  ).json()) as TableState;
}

describe("multi M1 — le MJ désigne les personnages par leur siège", () => {
  it("route options, Souffle et jet au bon personnage, même sans action de sa part", async () => {
    const { hote, joueur, sessionId, kael, mira } = await table("sieges");
    const socket = await openSocket(joueur, sessionId);
    await socket.waitFor("state");

    // Seul l'hôte agit (forçage) ; le MJ demande pourtant un jet à Mira. En
    // v1, le jet retombait sur l'acteur : on sommait Kaelen de lancer.
    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je pousse la porte" });
    mockAnthropicScene(
      ["La porte cède, et quelque chose bouge derrière Mira."],
      scene({
        choices: [{ character: "J1", options: ["Je m'avance", "Je recule"] }],
        roll: [
          {
            character: "J2",
            reason: "repérer la créature",
            difficulty: "normal",
            stance: "neutral",
            bonuses: [],
            skills: [],
          },
        ],
        patch: { souffle: [{ character: "J1", delta: -1 }] },
      }),
    );
    await finDuTour(hote, sessionId, await post(hote, `/api/sessions/${sessionId}/turn/resolve`));

    // Le MJ a lu les sièges devant les noms.
    expect(lastAnthropicPrompt()).toContain("[J1] Kaelen Vorr : je pousse la porte");

    const s = await etat(hote, sessionId);
    expect(s.seats).toEqual({ [kael]: "J1", [mira]: "J2" });
    expect(s.characters[kael].souffle).toBe(2);
    expect(s.characters[mira].souffle).toBe(3);
    expect(s.characters[mira].pending_roll?.reason).toBe("repérer la créature");
    expect(s.characters[kael].pending_roll).toBeNull();

    // Les joueurs reçoivent des noms et des ids, jamais les sièges.
    expect(s.scene?.choices).toEqual([
      { character: "Kaelen Vorr", character_id: kael, options: ["Je m'avance", "Je recule"] },
    ]);
    const recu = await socket.waitFor("scene");
    expect(JSON.stringify(recu.data)).not.toContain('"J1"');
    const texte = socket.events
      .filter((e) => e.event === "narration")
      .map((e) => e.data.text)
      .join("");
    expect(texte).toContain("Kaelen Vorr :\n- Je m'avance");
    socket.ws.close();
  });

  it("fixe l'ordre du tour par tour en sièges, et nomme qui l'on attend", async () => {
    const { hote, joueur, sessionId, mira } = await table("ordre");
    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je dégaine" });
    mockAnthropicScene(
      ["Les lames sortent."],
      scene({
        choices: [{ character: "J2", options: ["Je frappe", "Je pare"] }],
        patch: { turn_mode: "sequential", turn_order: ["J2", "J1"] },
      }),
    );
    await finDuTour(
      joueur,
      sessionId,
      await post(joueur, `/api/sessions/${sessionId}/turn`, { player_input: "je recule" }),
    );

    // Mira d'abord : l'hôte qui agit est refusé, avec le nom ET l'id attendus.
    const refus = await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je frappe" });
    expect(refus.status).toBe(409);
    const body = (await refus.json()) as { awaiting: string; awaiting_id: string; order: string[] };
    expect(body.awaiting).toBe("Mira Sol");
    expect(body.awaiting_id).toBe(mira);
    expect(body.order).toEqual(["Mira Sol", "Kaelen Vorr"]);
  });
});

describe("multi M1 — le fil d'events se rattrape", () => {
  it("rend à un socket qui revient ce qu'il a manqué, et rien d'autre", async () => {
    const { hote, joueur, sessionId } = await table("rattrapage-ws");
    const premier = await openSocket(joueur, sessionId);
    const etatInitial = await premier.waitFor("state");
    const curseur = `${etatInitial.epoch}:${etatInitial.seq}`;
    premier.ws.close();

    // Un tour entier se joue pendant que l'écran du joueur est verrouillé.
    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "j'avance" });
    mockAnthropicStream(["La rue se vide. Que faites-vous ?"]);
    await finDuTour(hote, sessionId, await post(hote, `/api/sessions/${sessionId}/turn/resolve`));

    const retour = await openSocket(joueur, sessionId, curseur);
    await retour.waitFor("done");
    // Pas d'état complet : juste la suite du fil, dans l'ordre.
    expect(retour.events.some((e) => e.event === "state")).toBe(false);
    expect(retour.events[0].event).toBe("resumed");
    const texte = retour.events
      .filter((e) => e.event === "narration")
      .map((e) => e.data.text)
      .join("");
    expect(texte).toBe("La rue se vide. Que faites-vous ?");
    const seqs = retour.events.filter((e) => e.event !== "resumed" && e.event !== "presence").map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(seqs[0]).toBeGreaterThan(etatInitial.seq);
    retour.ws.close();
  });

  it("repart de l'état complet quand le curseur ne vaut plus rien", async () => {
    const { joueur, sessionId } = await table("rattrapage-perdu");
    const s = await etat(joueur, sessionId);
    expect(s.cursor.seq).toBeGreaterThanOrEqual(0);

    // Époque d'un DO évincé depuis : le fil ne peut pas être recousu.
    const socket = await openSocket(joueur, sessionId, "deadbeef:3");
    const state = await socket.waitFor("state");
    expect(state.epoch).toBe(s.cursor.epoch);
    expect(socket.events.some((e) => e.event === "resumed")).toBe(false);
    socket.ws.close();
  });
});

describe("multi M1 — un tour raté ne perd aucune action", () => {
  it("remet les actions en attente, et la table peut rejouer", async () => {
    const { hote, joueur, sessionId } = await table("echec");
    // Les deux présents : sinon la présence fait partir le tour de l'hôte seul.
    const socket = await openSocket(hote, sessionId);
    const autre = await openSocket(joueur, sessionId);
    await socket.waitFor("state");
    await autre.waitFor("state");

    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je crochète" });
    mockAnthropicError(401, "invalid x-api-key");
    await finDuTour(
      joueur,
      sessionId,
      await post(joueur, `/api/sessions/${sessionId}/turn`, { player_input: "je fais le guet" }),
    );

    // L'échec est dit à toute la table, avec sa raison…
    const erreur = await socket.waitFor("error");
    expect(erreur.data.status).toBe(401);
    // …et les deux actions sont de nouveau en attente : personne ne tient
    // plus de flux à qui redemander son texte.
    const apres = await etat(hote, sessionId);
    expect(apres.submitted).toHaveLength(2);
    expect(apres.resolving).toBe(false);
    expect(apres.turn_count).toBe(1);

    // L'hôte relance : les deux actions partent, sans que personne ne réécrive.
    mockAnthropicStream(["Le verrou cède pendant que Mira guette. Et ensuite ?"]);
    await finDuTour(hote, sessionId, await post(hote, `/api/sessions/${sessionId}/turn/resolve`));
    expect(lastAnthropicPrompt()).toContain("je crochète");
    expect(lastAnthropicPrompt()).toContain("je fais le guet");
    expect((await etat(hote, sessionId)).turn_count).toBe(2);
    socket.ws.close();
    autre.ws.close();
  });
});

// ── Retours de la première partie à deux (14/12/2026) ─────────────────────

const jetPour = (siege: string, reason: string) => ({
  character: siege,
  reason,
  difficulty: "normal",
  stance: "neutral",
  bonuses: [],
  skills: [],
});

describe("multi M1 — jets et tour par tour", () => {
  it("raconte la suite d'un jet hors de son tour, sans faire tourner la main ni doubler le jet", async () => {
    const { hote, joueur, sessionId } = await table("jet-combat");
    const vue = await openSocket(hote, sessionId);
    await vue.waitFor("state");

    // Combat : Kaelen a la main, mais le MJ demande un jet à Mira.
    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je dégaine" });
    mockAnthropicScene(
      ["Les lames sortent ; une ombre fond sur Mira."],
      scene({
        choices: [{ character: "J1", options: ["Je frappe", "Je pare"] }],
        roll: [jetPour("J2", "esquiver l'ombre")],
        patch: { turn_mode: "sequential", turn_order: ["J1", "J2"] },
      }),
    );
    await finDuTour(hote, sessionId, await post(hote, `/api/sessions/${sessionId}/turn/resolve`));

    const jet = await post(joueur, `/api/sessions/${sessionId}/roll`, {});
    expect(jet.status).toBe(200);
    // La suite du jet n'est pas « hors tour » : en v1 elle était refusée, et
    // le jet restait en suspens pour toujours.
    mockAnthropicStream(["Mira roule sous la lame. Kaelen, à toi."]);
    const suite = await post(joueur, `/api/sessions/${sessionId}/turn`, { player_input: "" });
    expect(suite.status).toBe(202);
    await finDuTour(joueur, sessionId, suite);
    expect((await etat(hote, sessionId)).turn_count).toBe(3);

    // Kaelen a toujours la main : la suite d'un jet n'est pas un tour.
    mockAnthropicStream(["La lame de Kaelen siffle."]);
    const frappe = await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je frappe" });
    expect(frappe.status).toBe(202);
    await finDuTour(hote, sessionId, frappe);

    // Le jet de Mira n'est montré qu'une fois aux autres.
    expect(vue.events.filter((e) => e.event === "roll")).toHaveLength(1);
    vue.ws.close();
  });

  it("raconte un jet resté en suspens avant d'en exiger un autre", async () => {
    const { hote, joueur, sessionId } = await table("jet-suspens");
    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "j'écoute" });
    mockAnthropicScene(["Un bruit, derrière Mira."], scene({ roll: [jetPour("J2", "repérer")] }));
    await finDuTour(hote, sessionId, await post(hote, `/api/sessions/${sessionId}/turn/resolve`));
    expect((await post(joueur, `/api/sessions/${sessionId}/roll`, {})).status).toBe(200);

    // Le jet n'est pas raconté (suite coupée) et le MJ en demande un autre.
    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "j'attends" });
    mockAnthropicScene(["Le bruit revient."], scene({ roll: [jetPour("J2", "repérer encore")] }));
    await finDuTour(hote, sessionId, await post(hote, `/api/sessions/${sessionId}/turn/resolve`));

    // Relancer est refusé, mais le refus rend le jet en suspens…
    const relance = await post(joueur, `/api/sessions/${sessionId}/roll`, {});
    expect(relance.status).toBe(409);
    const refus = (await relance.json()) as { error: string; roll: { outcome: string } | null };
    expect(refus.error).toBe("roll_already_pending");
    expect(refus.roll?.outcome).toBeTruthy();
    // …et sa suite passe, au lieu de redemander le jet suivant en boucle.
    mockAnthropicStream(["Mira repère la silhouette."]);
    const suite = await post(joueur, `/api/sessions/${sessionId}/turn`, { player_input: "" });
    expect(suite.status).toBe(202);
    await finDuTour(joueur, sessionId, suite);
    expect(lastAnthropicPrompt()).toContain("Mira");
  });

  it("fait tourner la main même quand le MJ redit le même ordre à chaque tour", async () => {
    const { hote, joueur, sessionId } = await table("ordre-redit");
    const combat = scene({
      choices: [
        { character: "J1", options: ["Je frappe", "Je pare"] },
        { character: "J2", options: ["Je tire", "Je fuis"] },
      ],
      patch: { turn_mode: "sequential", turn_order: ["J1", "J2"] },
    });
    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je dégaine" });
    mockAnthropicScene(["Le combat commence."], combat);
    await finDuTour(hote, sessionId, await post(hote, `/api/sessions/${sessionId}/turn/resolve`));

    // Kaelen joue ; le MJ redit « sequential, J1 puis J2 » : la main passe
    // quand même à Mira. En v1, elle revenait à J1 à chaque tour.
    mockAnthropicScene(["Kaelen frappe."], combat);
    await finDuTour(
      hote,
      sessionId,
      await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je frappe" }),
    );
    const refus = await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je refrappe" });
    expect(refus.status).toBe(409);
    expect(((await refus.json()) as { awaiting: string }).awaiting).toBe("Mira Sol");

    mockAnthropicScene(["Mira tire."], combat);
    await finDuTour(
      joueur,
      sessionId,
      await post(joueur, `/api/sessions/${sessionId}/turn`, { player_input: "je tire" }),
    );
    // Retour à Kaelen, puis le MJ repasse en simultané : tout le monde peut agir.
    mockAnthropicScene(["L'ombre s'enfuit."], scene({ patch: { turn_mode: "simultaneous" } }));
    await finDuTour(
      hote,
      sessionId,
      await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je poursuis" }),
    );
    const libre = await post(joueur, `/api/sessions/${sessionId}/turn`, { player_input: "je souffle" });
    expect(libre.status).toBe(202);
  });

  it("donne la main à celui que le MJ interpelle en passant au tour par tour", async () => {
    const { hote, joueur, sessionId } = await table("main-interpellee");
    await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je dégaine" });
    // L'ordre commence par Kaelen, mais les options vont à Mira.
    mockAnthropicScene(
      ["L'ombre se tourne vers Mira."],
      scene({
        choices: [{ character: "J2", options: ["Je frappe", "Je fuis"] }],
        patch: { turn_mode: "sequential", turn_order: ["J1", "J2"] },
      }),
    );
    await finDuTour(hote, sessionId, await post(hote, `/api/sessions/${sessionId}/turn/resolve`));

    const refus = await post(hote, `/api/sessions/${sessionId}/turn`, { player_input: "je frappe" });
    expect(refus.status).toBe(409);
    expect(((await refus.json()) as { awaiting: string }).awaiting).toBe("Mira Sol");

    // Le MJ sait qui a la main, et à qui vont les options après ce tour.
    mockAnthropicStream(["Mira frappe."]);
    await finDuTour(
      joueur,
      sessionId,
      await post(joueur, `/api/sessions/${sessionId}/turn`, { player_input: "je frappe" }),
    );
    const prompt = lastAnthropicPrompt();
    expect(prompt).toContain("Régime : tour par tour (ordre : [J1] Kaelen Vorr, [J2] Mira Sol)");
    expect(prompt).toContain("la main est à [J1] Kaelen Vorr");
  });
});
