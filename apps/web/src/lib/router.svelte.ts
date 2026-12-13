// Routeur à hash, minimal : #/bibliotheque, #/connexion… — pas de fallback
// SPA à configurer côté Worker, l'ancien front garde la racine pendant la
// transition. Chaque changement d'écran passe par la View Transitions API
// (fondu + léger glissé, voir tokens.css) quand le navigateur la connaît.
import { tick } from "svelte";

function current(): string {
  const hash = location.hash.replace(/^#/, "");
  return hash.startsWith("/") ? hash : "/";
}

export const route = $state({ path: current() });

function reducedMotion(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function swap(path: string): void {
  if (path === route.path) return;
  const update = async () => {
    route.path = path;
    await tick();
    window.scrollTo({ top: 0 });
  };
  const doc = document as Document & {
    startViewTransition?: (cb: () => Promise<void>) => unknown;
  };
  if (!doc.startViewTransition || reducedMotion()) {
    void update();
    return;
  }
  doc.startViewTransition(update);
}

addEventListener("hashchange", () => swap(current()));

export function go(path: string): void {
  if (current() === path) return;
  location.hash = path;
}

/** Lien vers un écran de l'interface actuelle (servie sur /). */
export const legacy = (path: string): string => `/#${path}`;
