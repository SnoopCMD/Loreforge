// Libellés et dates, en français.

const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });

/** « il y a 3 jours », « hier », « à l'instant »… */
export function relativeTime(ts: number, now = Date.now()): string {
  const s = Math.round((ts - now) / 1000);
  const abs = Math.abs(s);
  if (abs < 45) return "à l'instant";
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(s / 86400), "day");
  if (abs < 86400 * 365) return rtf.format(Math.round(s / (86400 * 30)), "month");
  return rtf.format(Math.round(s / (86400 * 365)), "year");
}

export const BIBLE_STATUS: Record<string, string> = {
  draft: "Brouillon",
  analyzing: "Analyse en cours",
  analyzed: "Analysée",
  ready: "Prête",
};

export const SESSION_STATUS: Record<string, string> = {
  lobby: "Salon",
  setup: "Mise en place",
  playing: "En cours",
  finished: "Terminée",
};

/** Salutation selon l'heure. */
export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 5 || h >= 18) return "Bonsoir";
  return "Bonjour";
}
