// Frise chronologique (R5) : une LECTURE de la section « Chronologie » de la
// bible, jamais une donnée à part. Les chronologies réelles sont rarement
// datées : ce sont des ères successives et des événements ordonnés. D'où une
// convention souple, celle que l'auteur écrit déjà le plus souvent :
//   ### Nom de l'ère (repère)        → une ère ; le texte qui suit la décrit
//   - **Date — Titre** — description → un événement (date facultative)
//   1. **Titre** : description      → idem, en liste numérotée
// Le reste (paragraphes, tableaux, citations) décrit l'ère où il se trouve ;
// les lignes « ❓ » sont des questions ouvertes. Chaque élément porte sa
// position exacte dans le texte, pour que la frise réécrive en place. Pur.

export interface TimelineEvent {
  date: string | null;
  title: string;
  body: string;
  /** Marqueur de liste d'origine (« - », « 1. »…), gardé à la réécriture. */
  marker: string;
  /** Position de l'élément de liste dans le texte de la section. */
  start: number;
  end: number;
  now: boolean;
}

export interface TimelineEra {
  /** Intitulé tel qu'écrit (cible des liens internes). */
  heading: string;
  title: string;
  date: string | null;
  level: number;
  /** Texte descriptif de l'ère (markdown), hors événements et questions. */
  intro: string;
  events: TimelineEvent[];
  /** De la ligne de titre à la fin de l'ère (avant le titre suivant). */
  start: number;
  end: number;
  now: boolean;
}

export interface Timeline {
  /** Texte placé avant la première ère. */
  intro: string;
  /** Événements placés avant la première ère. */
  events: TimelineEvent[];
  eras: TimelineEra[];
  questions: string[];
  /** Au moins une ère ou un événement reconnus. */
  structured: boolean;
}

const NOW = /\b(pr[ée]sent|aujourd'hui|de nos jours|[ée]poque actuelle|maintenant)\b/i;
const DATEISH =
  /^(?:(?:an|année|en|vers|dès|circa|c\.)\s+)?[−–-]?\s?\d[\d\s.,]*(?:\s*(?:av\.?|apr\.?|ap\.?|avant|après)\s*[\p{L}.\-]+)?(?:\s*(?:ans?|siècles?|millénaires?))?$|^[IVXLC]+(?:e|ème|er)\s+(?:siècle|millénaire)|^\d+(?:e|ème|er)\s+(?:siècle|millénaire)/iu;

/** Un repère de date, ou un intervalle de deux repères. */
function isDate(s: string): boolean {
  if (DATEISH.test(s)) return true;
  const parts = s.split(/\s*(?:–|—|-|à|au)\s+|\s+(?:–|-)\s*/);
  if (parts.length === 2 && parts.every((p) => DATEISH.test(p.trim()))) return true;
  return /\d/.test(s) && s.length <= 24;
}

/** « 1692 — Procès » → date + titre ; « Ère de la Création (−10 000) » aussi. */
export function splitDate(raw: string): { date: string | null; title: string } {
  const text = raw.trim();
  const paren = /^([^()]+?)\s*\(([^()]*\d[^()]*)\)\s*$/.exec(text);
  if (paren) return { date: paren[2].trim(), title: paren[1].trim() };
  // Le tiret long sépare d'abord : « 1580 – 1630 — Âge des bûchers » garde son intervalle.
  for (const sep of [" — ", " · ", " : ", " – ", " - "]) {
    const at = text.indexOf(sep);
    if (at <= 0 || at > 40) continue;
    const left = text.slice(0, at).trim();
    if (isDate(left)) return { date: left, title: text.slice(at + sep.length).trim() };
  }
  if (DATEISH.test(text)) return { date: text, title: "" };
  return { date: null, title: text };
}

const plain = (s: string) => s.replace(/\*\*|__|[*_`]/g, "").trim();

const LIST = /^( {0,3})([-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const QUESTION = /^\s*(?:[-*+]\s+)?(?:❓|\?\s|Question\s*:)/u;

/** Un élément de liste devient un événement s'il a un intitulé repérable. */
function eventOf(text: string, marker: string, start: number, end: number): TimelineEvent {
  const flat = text.replace(/\n\s*/g, " ").trim();
  let head: string;
  let body: string;
  const bold = /^\*\*(.+?)\*\*\s*(?:[—–:.-]\s*)?(.*)$/s.exec(flat);
  if (bold) {
    head = bold[1];
    body = bold[2];
  } else {
    const cut = /^(.{2,90}?)\s+(?:—|–)\s+(.+)$/s.exec(flat) ?? /^(.{2,90}?)\s*:\s+(.+)$/s.exec(flat);
    if (cut) {
      head = cut[1];
      body = cut[2];
    } else {
      head = flat;
      body = "";
    }
  }
  const { date, title } = splitDate(plain(head));
  return {
    date,
    title: title || (date ? "" : plain(head)),
    body: body.trim(),
    marker,
    start,
    end,
    now: NOW.test(head) || NOW.test(body),
  };
}

export function parseTimeline(md: string): Timeline {
  const text = md.replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const offsets: number[] = [];
  let pos = 0;
  for (const l of lines) {
    offsets.push(pos);
    pos += l.length + 1;
  }
  const lineEnd = (i: number) => offsets[i] + lines[i].length;
  /** Fin de la dernière ligne non vide avant la ligne `i`. */
  const lastFilled = (i: number) => {
    let k = i - 1;
    while (k >= 0 && lines[k].trim() === "") k--;
    return k < 0 ? 0 : lineEnd(k);
  };

  const tl: Timeline = { intro: "", events: [], eras: [], questions: [], structured: false };
  let era: TimelineEra | null = null;
  const introParts: string[] = [];
  let fenced = false;

  const flushIntro = () => {
    const intro = introParts.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (era) era.intro = intro;
    else tl.intro = intro;
    introParts.length = 0;
  };

  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*```/.test(l)) fenced = !fenced;
    const h = !fenced ? HEADING.exec(l) : null;
    // Un titre qui redit « Chronologie » enveloppe la section : ce n'est pas une ère.
    if (h && h[1].length >= 2 && /chronolog/i.test(h[2])) {
      i++;
      continue;
    }
    if (h && h[1].length >= 2) {
      flushIntro();
      if (era) era.end = lastFilled(i);
      const heading = h[2].trim();
      const { date, title } = splitDate(plain(heading));
      era = {
        heading,
        title: title || plain(heading),
        date,
        level: h[1].length,
        intro: "",
        events: [],
        start: offsets[i],
        end: text.length,
        now: NOW.test(heading),
      };
      tl.eras.push(era);
      i++;
      continue;
    }
    if (!fenced && QUESTION.test(l)) {
      tl.questions.push(l.replace(/^\s*(?:[-*+]\s+)?(?:❓\s*|\?\s|Question\s*:\s*)/u, "").trim());
      i++;
      continue;
    }
    const li = !fenced ? LIST.exec(l) : null;
    if (li && li[1].length === 0) {
      // L'élément et ses lignes de suite (indentées, ou collées sans ligne vide).
      let j = i + 1;
      while (j < lines.length) {
        const n = lines[j];
        if (n.trim() === "") {
          // Une ligne vide suivie d'une suite indentée appartient encore à l'élément.
          if (j + 1 < lines.length && /^\s{2,}\S/.test(lines[j + 1])) {
            j++;
            continue;
          }
          break;
        }
        if (/^\S/.test(n) && (LIST.test(n) || HEADING.test(n))) break;
        j++;
      }
      const start = offsets[i];
      const end = lineEnd(j - 1);
      const body = [li[3], ...lines.slice(i + 1, j)].join("\n");
      const ev = eventOf(body, li[2], start, end);
      (era ? era.events : tl.events).push(ev);
      i = j;
      continue;
    }
    introParts.push(l);
    i++;
  }
  flushIntro();
  if (era) era.end = lastFilled(lines.length);
  // Une ère qui parle du présent, ou qui contient l'événement présent, est « maintenant ».
  for (const e of tl.eras) {
    if (!e.now && (e.events.some((ev) => ev.now) || (e.events.length === 0 && NOW.test(e.intro.slice(0, 300))))) {
      e.now = true;
    }
  }
  tl.structured = tl.eras.length > 0 || tl.events.length > 0;
  return tl;
}

/** Réécrit un événement sous sa forme canonique, marqueur d'origine compris. */
export function formatEvent(marker: string, ev: { date: string | null; title: string; body: string }): string {
  const date = ev.date?.trim();
  const title = ev.title.trim();
  const head = date && title ? `${date} — ${title}` : date || title;
  const body = ev.body.replace(/\s*\n\s*/g, " ").trim();
  return `${marker} **${head}**${body ? ` — ${body}` : ""}`;
}
