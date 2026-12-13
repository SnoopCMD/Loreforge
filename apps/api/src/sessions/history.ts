// Assemblage de l'historique envoyé au MJ : logique pure, testable.
//
// Depuis le protocole MJ v2, un tour MJ se termine par un appel scene_update.
// L'API exige que chaque tool_use soit suivi, dans le message utilisateur
// suivant, d'un tool_result du même id — et qu'un tool_result ne référence
// jamais un tool_use absent de la requête. La fenêtre glissante et les bornes
// d'acte coupent l'historique : on n'ajoute donc un tool_result que si le
// tool_use correspondant est bien dans la liste.

import type Anthropic from "@anthropic-ai/sdk";
import { SCENE_TOOL_NAME } from "./scene";

export interface HistoryTurn {
  role: "user" | "assistant";
  text: string;
  scene?: { id: string; input: unknown };
  model_text?: string;
}

type Block = Anthropic.TextBlockParam | Anthropic.ToolUseBlockParam | Anthropic.ToolResultBlockParam;
type CacheControl = Anthropic.CacheControlEphemeral;

/** Réponse au tool_use d'un tour : l'outil n'a rien à rendre au modèle. */
export const SCENE_ACK = "ok";

function ack(id: string): Anthropic.ToolResultBlockParam {
  return { type: "tool_result", tool_use_id: id, content: SCENE_ACK };
}

function turnBlocks(turn: HistoryTurn, previous: HistoryTurn | undefined): Block[] {
  const blocks: Block[] = [];
  if (turn.role === "assistant") {
    const text = turn.scene ? (turn.model_text ?? turn.text) : turn.text;
    if (text !== "") blocks.push({ type: "text", text });
    if (turn.scene) {
      blocks.push({
        type: "tool_use",
        id: turn.scene.id,
        name: SCENE_TOOL_NAME,
        input: turn.scene.input as Record<string, unknown>,
      });
    }
    return blocks;
  }
  // tool_result en tête : l'API veut les résultats avant tout texte.
  if (previous?.role === "assistant" && previous.scene) blocks.push(ack(previous.scene.id));
  if (turn.text !== "") blocks.push({ type: "text", text: turn.text });
  return blocks;
}

/**
 * Historique de l'acte courant + message du tour.
 *
 * Deux points de cache : l'ancre (résumés des actes clos, en tête du premier
 * message, immobile de tout l'acte) et le dernier tour stocké (cache
 * incrémental : l'historique ne fait que s'allonger).
 */
export function assembleMessages(
  turns: HistoryTurn[],
  actsBlock: string | null,
  sentText: string,
  cache: CacheControl,
): Anthropic.MessageParam[] {
  const ancre: Anthropic.TextBlockParam | null = actsBlock
    ? { type: "text", text: actsBlock, cache_control: cache }
    : null;

  const messages: Anthropic.MessageParam[] = turns.map((turn, i) => {
    const blocks = turnBlocks(turn, turns[i - 1]);
    if (i === 0 && ancre) blocks.unshift(ancre);
    if (i === turns.length - 1 && blocks.length > 0) {
      const last = blocks[blocks.length - 1];
      blocks[blocks.length - 1] = { ...last, cache_control: cache } as Block;
    }
    // Un tour vide laisserait un contenu vide, et un tour de texte simple
    // garde sa forme chaîne historique : le préfixe des sessions en cours
    // reste identique à l'octet près, donc leur cache tient au déploiement.
    const only = blocks[0];
    if (
      blocks.length === 0 ||
      (blocks.length === 1 && only.type === "text" && !only.cache_control)
    ) {
      return { role: turn.role, content: turn.text };
    }
    return { role: turn.role, content: blocks };
  });

  const last = turns[turns.length - 1];
  const tail: Block[] = [];
  if (last?.role === "assistant" && last.scene) tail.push(ack(last.scene.id));
  // Acte tout juste ouvert : l'ancre voyage en tête du message du tour, dans
  // son propre bloc, devant le contexte volatile.
  if (turns.length === 0 && ancre) tail.push(ancre);
  tail.push({ type: "text", text: sentText });

  messages.push({
    role: "user",
    content: tail.length === 1 ? sentText : tail,
  });
  return messages;
}
