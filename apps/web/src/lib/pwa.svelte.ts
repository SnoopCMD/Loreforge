// Application installable (PWA) : enregistrement du service worker et
// invitation à installer Loreforge sur l'écran d'accueil.
//
// - Chrome / Edge / Android : l'événement `beforeinstallprompt` est gardé, et
//   le bouton « Installer » ouvre la vraie boîte d'installation du système.
// - iPhone / iPad (Safari) : pas d'événement ; on explique le geste
//   « Partager → Sur l'écran d'accueil ».
// - Déjà installée (lancée en mode autonome) : rien à proposer.

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "lf:install-dismissed";

function standalone(): boolean {
  return (
    matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
}

let deferred: InstallPromptEvent | null = null;

export const pwa = $state({
  /** L'app tourne installée (écran d'accueil). */
  installed: standalone(),
  /** Le navigateur propose sa propre boîte d'installation. */
  canPrompt: false,
  /** Safari iOS : installation manuelle par le menu Partager. */
  ios: isIos() && !standalone(),
  /** L'invitation de l'accueil a été écartée. */
  dismissed: localStorage.getItem(DISMISS_KEY) === "1",
  /** Notice d'installation iOS ouverte. */
  iosHelp: false,
});

/** Peut-on proposer l'installation sur cet appareil ? */
export const installable = (): boolean => !pwa.installed && (pwa.canPrompt || pwa.ios);

addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e as InstallPromptEvent;
  pwa.canPrompt = true;
});

addEventListener("appinstalled", () => {
  deferred = null;
  pwa.canPrompt = false;
  pwa.installed = true;
});

matchMedia("(display-mode: standalone)").addEventListener("change", () => (pwa.installed = standalone()));

/** Ouvre l'installation : boîte du système, ou notice iOS. */
export async function install(): Promise<void> {
  if (deferred) {
    const ev = deferred;
    deferred = null;
    pwa.canPrompt = false;
    await ev.prompt();
    const { outcome } = await ev.userChoice;
    if (outcome === "accepted") pwa.installed = true;
    return;
  }
  if (pwa.ios) pwa.iosHelp = true;
}

export function dismissInstall(): void {
  pwa.dismissed = true;
  localStorage.setItem(DISMISS_KEY, "1");
}

/** Efface du cache hors ligne les réponses du compte qui se déconnecte. */
export function forgetOfflineData(): void {
  navigator.serviceWorker?.controller?.postMessage("lf:signout");
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {
      /* non bloquant : l'app marche sans */
    });
  });
}
