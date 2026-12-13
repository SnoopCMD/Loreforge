// Conversations avec les PNJ (R3) : un tour peut être adressé à un ou
// plusieurs personnages présents. Ce n'est PAS un fil séparé : le tour entre
// dans l'histoire unique de la partie, marqué de ses interlocuteurs, et le MJ
// le joue en dialogue. L'écran de scène s'en sert pour afficher l'échange à
// part, sans qu'aucune mémoire ne se scinde.

export type TalkPhase = "open" | "say" | "close";

export interface Talk {
  with: string[];
  phase: TalkPhase;
}

const MAX_TALK_PEOPLE = 4;
const MAX_TALK_NAME = 80;
const PHASES: readonly TalkPhase[] = ["open", "say", "close"];

/** Lit `talk` dans le corps de /turn : null s'il est absent, "invalid" s'il est mal formé. */
export function parseTalk(raw: unknown): Talk | null | "invalid" {
  if (raw === undefined || raw === null) return null;
  const t = raw as { with?: unknown; phase?: unknown };
  if (!Array.isArray(t.with) || !PHASES.includes(t.phase as TalkPhase)) return "invalid";
  const names: string[] = [];
  for (const n of t.with) {
    if (typeof n !== "string") return "invalid";
    const name = n.trim();
    if (!name || name.length > MAX_TALK_NAME) return "invalid";
    if (!names.some((x) => x.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  if (names.length === 0 || names.length > MAX_TALK_PEOPLE) return "invalid";
  return { with: names, phase: t.phase as TalkPhase };
}

function listNames(names: string[]): string {
  return names.length < 2
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} et ${names.at(-1)}`;
}

/**
 * Saisie persistée dans l'historique : le MJ relit plus tard à qui le joueur
 * s'adressait. La saisie libre reste telle quelle derrière l'étiquette.
 */
export function talkMessage(talk: Talk, input: string): string {
  const who = listNames(talk.with);
  if (talk.phase === "open") return `[Conversation : ${who}] J'aborde ${who}.`;
  if (talk.phase === "close") return `[Fin de conversation : ${who}]`;
  const said = input.trim();
  return said ? `[Conversation : ${who}] ${said}` : `[Conversation : ${who}]`;
}

/** Ce que le joueur voit de sa saisie : la réplique seule, rien pour aborder ou partir. */
export function talkDisplayText(talk: Talk, storedText: string): string {
  if (talk.phase !== "say") return "";
  return storedText.replace(/^\[Conversation : [^\]]*\]\s*/, "");
}

/** Consigne volatile du tour (bloc de contexte, jamais persistée). */
export function talkInstruction(talk: Talk): string {
  const who = listNames(talk.with);
  if (talk.phase === "close") {
    return `== FIN DE CONVERSATION ==
Le joueur met fin à l'échange avec ${who}. Clos-le en une ou deux phrases, puis
reviens à la scène : dans scene_update, choices redevient une liste d'ACTIONS,
comme d'habitude.`;
  }
  return `== CONVERSATION EN COURS ==
Le joueur s'adresse à ${who}.${
    talk.phase === "open"
      ? ` Il vient de l'aborder : décris l'approche et la première réaction en
quelques lignes, puis laisse-lui la parole.`
      : ""
  }
- Joue ce dialogue : répliques au style direct, gestes, silences. Le reste de
  la scène ne bouge pas, sauf si l'échange le provoque.
- Un jet seulement si le joueur tente d'imposer quelque chose (convaincre,
  mentir, intimider) et que l'enjeu le mérite.
- Dans scene_update : choices = 2 ou 3 RÉPLIQUES que le joueur pourrait dire à
  ${who}, à la première personne, au style direct, courtes, chacune une
  intention différente ; hotspots = [] ; present inchangé.`;
}
