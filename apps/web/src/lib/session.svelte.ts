// Session utilisateur côté front : chargée une fois au démarrage, mise à jour
// à la connexion et à la déconnexion. `undefined` = pas encore vérifiée.
import { fetchMe, logout as apiLogout, type User } from "./api";
import { forgetOfflineData } from "./pwa.svelte";

export const auth = $state<{ user: User | null | undefined }>({ user: undefined });

export async function refreshUser(): Promise<User | null> {
  auth.user = await fetchMe();
  return auth.user;
}

export async function signOut(): Promise<void> {
  try {
    await apiLogout();
  } finally {
    forgetOfflineData();
    auth.user = null;
  }
}

/** Prénom d'affichage : nom choisi, sinon la partie locale de l'email. */
export function displayName(user: User): string {
  if (user.display_name) return user.display_name;
  const local = user.email.split("@")[0] ?? user.email;
  return local.charAt(0).toUpperCase() + local.slice(1);
}
