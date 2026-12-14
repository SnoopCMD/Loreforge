import type { SessionCard } from "./api";
import { legacy } from "./router.svelte";

/** Où reprendre une partie : solo dans le nouvel écran, tables dans l'interface actuelle. */
export function sessionHref(s: SessionCard): string {
  if (s.mode !== "table") return `#/partie/${s.id}`;
  if (s.status === "lobby") return legacy(`/session/${s.id}/lobby`);
  if (s.status === "setup") return legacy(`/session/${s.id}/setup`);
  if (s.status === "finished") return legacy(`/session/${s.id}/end`);
  return legacy(`/session/${s.id}`);
}
