// Journal de partie (R4) : ce que le menu de jeu affiche — lieux visités,
// personnes rencontrées, quêtes, inventaire.
//
// Lieux et personnes se déduisent de la scène que le MJ décrit déjà à chaque
// tour (aucun token de plus). Quêtes et objets passent par patch.quests et
// patch.items de scene_update, seulement quand ils changent. Logique pure.

import { nameKey, resolveName, type CodexEntry, type SceneRefs } from "./codex-context";

export const QUEST_STATUSES = ["active", "done", "failed"] as const;
export type QuestStatus = (typeof QUEST_STATUSES)[number];
export const ITEM_CHANGES = ["gain", "lose"] as const;
export type ItemChange = (typeof ITEM_CHANGES)[number];

export interface JournalPlace {
  name: string;
  id: string | null;
  first_turn: number;
  last_turn: number;
  visits: number;
}

export interface JournalPerson {
  name: string;
  id: string | null;
  first_turn: number;
  last_turn: number;
}

export interface JournalQuest {
  name: string;
  id: string | null;
  status: QuestStatus;
  /** Objectif courant ; vide une fois la quête close. */
  objective: string;
  /** Étapes franchies, dans l'ordre. */
  steps: string[];
  first_turn: number;
  updated_turn: number;
}

export interface JournalItem {
  name: string;
  id: string | null;
  note: string;
  first_turn: number;
  /** « sheet » : possédé dès le départ, d'après la fiche du personnage. */
  source?: "sheet";
}

export interface Journal {
  places: JournalPlace[];
  people: JournalPerson[];
  quests: JournalQuest[];
  items: JournalItem[];
  /** L'inventaire de départ a été tiré de la fiche (une fois par partie). */
  seeded?: boolean;
}

export interface QuestUpdate {
  name: string;
  status: QuestStatus;
  objective: string;
  step: string;
}

export interface ItemUpdate {
  name: string;
  change: ItemChange;
  note: string;
}

const MAX_PLACES = 80;
const MAX_PEOPLE = 80;
const MAX_QUESTS = 30;
const MAX_ITEMS = 60;
const MAX_STEPS = 20;

export function emptyJournal(): Journal {
  return { places: [], people: [], quests: [], items: [] };
}

/** Un journal lu en storage, quelle que soit sa forme (absent, ancien). */
export function readJournal(raw: unknown): Journal {
  const j = (raw ?? {}) as Partial<Journal>;
  return {
    places: Array.isArray(j.places) ? j.places : [],
    people: Array.isArray(j.people) ? j.people : [],
    quests: Array.isArray(j.quests) ? j.quests : [],
    items: Array.isArray(j.items) ? j.items : [],
    ...(j.seeded ? { seeded: true } : {}),
  };
}

// ── Inventaire de départ ──

/** Ce que l'appel court renvoie : les objets que la fiche donne au personnage. */
export const STARTING_ITEMS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "note"],
        properties: {
          name: { type: "string", description: "Nom court de l'objet (« Radio portative »)." },
          note: { type: "string", description: "Détail utile en quelques mots, vide sinon." },
        },
      },
    },
  },
} as const;

export const STARTING_ITEMS_PROMPT = `Tu lis la fiche d'un personnage de jeu de rôle et les faits établis de sa partie.
Liste les OBJETS CONCRETS qu'il a sur lui ou avec lui : équipement, outils, armes,
instruments, documents, argent, objets fétiches. Seulement ce qui est écrit ou
établi, aucune déduction. Pas de capacités, de traits, de compagnons ni de lieux.
Pas un objet déjà perdu, donné ou détruit selon les faits.
Nom court ; la note précise un détail utile en quelques mots, ou reste vide.`;

export function buildStartingItemsMessage(sheet: string, facts: string[]): string {
  return [
    "Fiche du personnage :",
    sheet.trim(),
    "",
    "Faits établis de la partie :",
    facts.length ? facts.map((f) => `- ${f}`).join("\n") : "- (aucun)",
  ].join("\n");
}

/** Ajoute les objets de départ, sans doublon avec ce qui est déjà au sac. */
export function seedItems(journal: Journal, raw: unknown, entries: CodexEntry[]): Journal {
  const list = Array.isArray((raw as { items?: unknown })?.items) ? (raw as { items: unknown[] }).items : [];
  const items = [...journal.items];
  for (const row of list.slice(0, 20)) {
    const r = (row ?? {}) as { name?: unknown; note?: unknown };
    const name = typeof r.name === "string" ? r.name.trim().slice(0, 120) : "";
    if (!name) continue;
    const ref = resolveName(entries, name, ["item"]);
    if (items.some((it) => sameEntity(it, ref))) continue;
    const note = typeof r.note === "string" ? r.note.trim().slice(0, 200) : "";
    items.push({ name, id: ref.id, note, first_turn: 0, source: "sheet" });
  }
  return { ...journal, items: items.slice(-MAX_ITEMS), seeded: true };
}

// « Un colporteur », « la garde », « deux soldats » : des figurants, pas des
// rencontres à retenir — sauf s'ils ont une fiche dans le codex.
const DESCRIPTOR = /^(un|une|des|le|la|les|l'|l’|deux|trois|quelques|plusieurs)\s/i;

function sameEntity(a: { name: string; id: string | null }, b: { name: string; id: string | null }): boolean {
  return a.id && b.id ? a.id === b.id : nameKey(a.name) === nameKey(b.name);
}

/** Lieux visités et personnes rencontrées, d'après la scène du tour. */
export function recordScene(journal: Journal, refs: SceneRefs, turn: number): Journal {
  const places = [...journal.places];
  const loc = refs.location;
  if (loc?.name) {
    const i = places.findIndex((p) => sameEntity(p, loc));
    const last = places.reduce((best, p) => (p.last_turn > (best?.last_turn ?? -1) ? p : best), null as JournalPlace | null);
    if (i < 0) {
      places.push({ name: loc.name, id: loc.id, first_turn: turn, last_turn: turn, visits: 1 });
    } else {
      const known = places[i];
      // Une visite de plus seulement quand on y revient d'ailleurs.
      const back = last !== known;
      places[i] = { ...known, id: known.id ?? loc.id, last_turn: turn, visits: known.visits + (back ? 1 : 0) };
    }
  }

  const people = [...journal.people];
  for (const p of refs.present) {
    if (!p.name || (!p.id && DESCRIPTOR.test(p.name))) continue;
    if (p.kind === "faction") continue;
    const i = people.findIndex((q) => sameEntity(q, p));
    if (i < 0) people.push({ name: p.name, id: p.id, first_turn: turn, last_turn: turn });
    else people[i] = { ...people[i], id: people[i].id ?? p.id, last_turn: turn };
  }

  return {
    ...journal,
    places: places.slice(-MAX_PLACES),
    people: people.slice(-MAX_PEOPLE),
  };
}

/** Quêtes et objets, d'après patch.quests et patch.items. */
export function applyJournalPatch(
  journal: Journal,
  patch: { quests: QuestUpdate[]; items: ItemUpdate[] },
  entries: CodexEntry[],
  turn: number,
): Journal {
  const quests = [...journal.quests];
  for (const u of patch.quests) {
    const ref = resolveName(entries, u.name, ["quest"]);
    const i = quests.findIndex((q) => sameEntity(q, ref));
    const prev = i >= 0 ? quests[i] : null;
    const steps = [...(prev?.steps ?? [])];
    if (u.step && !steps.some((s) => nameKey(s) === nameKey(u.step))) steps.push(u.step);
    const next: JournalQuest = {
      // Le nom du codex prime : le MJ abrège parfois.
      name: prev?.name ?? (ref.id ? (entries.find((e) => e.id === ref.id)?.name ?? u.name) : u.name),
      id: prev?.id ?? ref.id,
      status: u.status,
      objective: u.status === "active" ? u.objective || prev?.objective || "" : "",
      steps: steps.slice(-MAX_STEPS),
      first_turn: prev?.first_turn ?? turn,
      updated_turn: turn,
    };
    if (i >= 0) quests[i] = next;
    else quests.push(next);
  }

  let items = [...journal.items];
  for (const u of patch.items) {
    const ref = resolveName(entries, u.name, ["item"]);
    const i = items.findIndex((it) => sameEntity(it, ref));
    if (u.change === "lose") {
      if (i >= 0) items = items.filter((_, k) => k !== i);
      continue;
    }
    if (i >= 0) {
      if (u.note) items[i] = { ...items[i], note: u.note };
      continue;
    }
    items.push({ name: u.name, id: ref.id, note: u.note, first_turn: turn });
  }

  return {
    ...journal,
    quests: quests.slice(-MAX_QUESTS),
    items: items.slice(-MAX_ITEMS),
  };
}

/**
 * Bloc du contexte de tour : quêtes en cours et inventaire. Les lieux et les
 * personnes n'y vont pas — le codex et les faits établis les couvrent déjà.
 */
export function buildJournalContext(journal: Journal): string {
  const active = journal.quests.filter((q) => q.status === "active");
  const parts: string[] = [];
  if (active.length) {
    parts.push(
      "Quêtes en cours (nom exact — objectif courant) :\n" +
        active.map((q) => `- ${q.name}${q.objective ? ` — ${q.objective}` : ""}`).join("\n"),
    );
  }
  parts.push(
    "Inventaire du personnage :\n" +
      (journal.items.length
        ? journal.items.map((it) => `- ${it.name}${it.note ? ` (${it.note})` : ""}`).join("\n")
        : "- (rien de notable)"),
  );
  return parts.join("\n");
}
