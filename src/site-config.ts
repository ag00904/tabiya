/**
 * Google sign-in and synced progress run on a free Firebase project (see README).
 * The config comes from VITE_FIREBASE_CONFIG at build time and can be pasted exactly as the
 * Firebase console shows it. These values are public identifiers, not secrets; access is
 * controlled by firestore.rules. Without a config the site works without accounts.
 */
export interface FirebaseConfig { apiKey: string; authDomain: string; projectId: string; appId: string }

function parse(text: string | undefined): FirebaseConfig | null {
  if (!text?.trim()) return null;
  const read = (k: string) => text.match(new RegExp(`["']?\\b${k}["']?\\s*:\\s*["']([^"']+)["']`))?.[1] ?? '';
  const c = { apiKey: read('apiKey'), authDomain: read('authDomain'), projectId: read('projectId'), appId: read('appId') };
  return Object.values(c).every(Boolean) ? c : null;
}
export const firebaseConfig = parse(import.meta.env.VITE_FIREBASE_CONFIG);
