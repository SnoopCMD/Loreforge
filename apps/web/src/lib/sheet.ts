// Libellés lisibles des champs d'une fiche de personnage (fiche générique ou
// dérivée de la bible : les clés inconnues sont mises en forme).
const SHEET_LABEL: Record<string, string> = {
  name: "Nom",
  concept: "Concept",
  temperament: "Tempérament",
  ability: "Capacité",
  weakness: "Faiblesse",
  hook: "Accroche",
  peuple: "Peuple",
  axe_magique: "Axe magique",
  aire_culturelle: "Aire culturelle",
  equipement: "Équipement",
  creature: "Créature",
  backstory: "Histoire",
  genre: "Genre",
  gender: "Genre",
};

export const sheetLabel = (k: string) => SHEET_LABEL[k] ?? k.replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase());

/** Les champs remplis d'une fiche, dans l'ordre, sans le nom. */
export const sheetRows = (sheet: Record<string, unknown> | null | undefined) =>
  Object.entries(sheet ?? {})
    .filter(([k, v]) => k !== "name" && (typeof v === "string" ? v.trim() : v !== null && v !== undefined))
    .map(([k, v]) => ({ key: k, label: sheetLabel(k), value: typeof v === "string" ? v : JSON.stringify(v) }));
