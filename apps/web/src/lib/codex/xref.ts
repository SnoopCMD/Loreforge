// Liens internes de la bible (R5) : « [texte](#bible:Section/Intertitre) ».
// La cible est désignée par titres (lisibles, et qui survivent à une
// réorganisation), encodés pour tenir dans le lien. Le meneur de jeu ne voit
// que le texte : les liens sont retirés du canon côté serveur.

export interface XrefTarget {
  section: string;
  heading?: string;
}

export const XREF_PREFIX = "#bible:";

export function makeRef(t: XrefTarget): string {
  return encodeURIComponent(t.section) + (t.heading ? `/${encodeURIComponent(t.heading)}` : "");
}

export function parseRef(ref: string): XrefTarget {
  const raw = ref.startsWith(XREF_PREFIX) ? ref.slice(XREF_PREFIX.length) : ref;
  const [s, h] = raw.split("/");
  const dec = (x: string) => {
    try {
      return decodeURIComponent(x);
    } catch {
      return x;
    }
  };
  return h ? { section: dec(s), heading: dec(h) } : { section: dec(s) };
}

export const refLabel = (t: XrefTarget) => (t.heading ? `${t.section} › ${t.heading}` : t.section);

/** Signale un clic sur un lien interne, où qu'il soit rendu. */
export const XREF_EVENT = "lf:xref";
export function followRef(ref: string) {
  window.dispatchEvent(new CustomEvent<XrefTarget>(XREF_EVENT, { detail: parseRef(ref) }));
}

/** À poser sur un conteneur de markdown rendu : les liens internes deviennent cliquables. */
export function onXrefClick(e: MouseEvent) {
  const a = (e.target as HTMLElement | null)?.closest?.("a.xref") as HTMLElement | null;
  if (!a?.dataset.ref) return;
  e.preventDefault();
  followRef(a.dataset.ref);
}
