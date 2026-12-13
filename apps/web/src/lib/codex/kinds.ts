// Habillage des types d'entrée côté front : icône et teinte. Les libellés et
// les champs viennent de l'API (source unique : apps/api/src/codex/kinds.ts).
import type { CodexKind } from "../api";
import type { IconName } from "../ui/Icon.svelte";

export const KIND_LOOK: Record<CodexKind, { icon: IconName; tint: string }> = {
  location: { icon: "pin", tint: "#2d6a6c" },
  character: { icon: "user", tint: "#a8381f" },
  faction: { icon: "flag", tint: "#6d3a5c" },
  item: { icon: "gem", tint: "#a0742a" },
  quest: { icon: "quest", tint: "#34477a" },
  concept: { icon: "bulb", tint: "#5d6b33" },
  rule: { icon: "rule", tint: "#5a544c" },
};
