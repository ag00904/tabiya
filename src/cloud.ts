import { useSyncExternalStore } from 'react';
import { canonical, emptyState, mergeStates } from './merge.mjs';
import { firebaseConfig } from './site-config';
import { clearData, getData, replaceData, setChangeListener, type Data } from './store';

export interface Account { uid: string; name: string; email: string; photo: string | null }
interface Cloud { ready: boolean; user: Account | null; status: 'idle' | 'syncing' | 'saved' | 'error' }

export const cloudEnabled = !!firebaseConfig;
const OWNER = 'tabiya-owner';
let state: Cloud = { ready: !cloudEnabled, user: null, status: 'idle' };
const subs = new Set<() => void>();
const set = (p: Partial<Cloud>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useCloud = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);

let api: Awaited<ReturnType<typeof connect>> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;

async function connect() {
  const [{ initializeApp }, A, F] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
  const app = initializeApp(firebaseConfig!);
  const auth = A.getAuth(app), db = F.getFirestore(app);
  if (import.meta.env.VITE_FIREBASE_EMULATOR) {
    A.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    F.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  return { auth, db, A, F };
}

/** Read, merge and write in one transaction, so two devices never overwrite each other. */
async function push() {
  if (!api || !state.user) return;
  const { db, F } = api;
  const uid = state.user.uid;
  set({ status: 'syncing' });
  try {
    const merged = await F.runTransaction(db, async (tx) => {
      const ref = F.doc(db, 'users', uid);
      const snap = await tx.get(ref);
      const remote: Data = snap.exists() ? { ...emptyState(), ...JSON.parse(snap.data().json) } : emptyState();
      const m = mergeStates(getData(), remote);
      if (!snap.exists() || canonical(m) !== canonical(remote)) tx.set(ref, { json: canonical(m), updated: F.serverTimestamp() });
      return m;
    });
    if (state.user?.uid !== uid) return;
    // Something may have been saved locally while the transaction ran.
    const latest = mergeStates(getData(), merged);
    if (canonical(latest) !== canonical(getData())) replaceData(latest);
    set({ status: 'saved' });
  } catch (e) { console.error('Sync failed', e); set({ status: 'error' }); }
}
export function sync(): Promise<void> {
  clearTimeout(timer);
  running = (running ?? Promise.resolve()).then(push);
  return running;
}

export async function startCloud() {
  if (!cloudEnabled) return;
  try {
    api = await connect();
    api.A.onAuthStateChanged(api.auth, (u) => {
      if (!u) { set({ ready: true, user: null, status: 'idle' }); return; }
      // Progress left in this browser by a different account must not leak into this one.
      const owner = localStorage.getItem(OWNER);
      if (owner && owner !== u.uid) clearData();
      localStorage.setItem(OWNER, u.uid);
      set({ ready: true, user: { uid: u.uid, name: u.displayName ?? 'You', email: u.email ?? '', photo: u.photoURL } });
      void sync();
    });
    setChangeListener(() => { if (state.user) { clearTimeout(timer); timer = setTimeout(sync, 2000); } });
    document.addEventListener('visibilitychange', () => { if (state.user) void sync(); });
  } catch (e) { console.error(e); set({ ready: true, status: 'error' }); }
}

export async function signIn() {
  if (!api) throw new Error('Sign-in is still loading. Try again in a moment.');
  if (import.meta.env.VITE_FIREBASE_EMULATOR) { // the emulator accepts a made-up Google identity
    await api.A.signInWithCredential(api.auth, api.A.GoogleAuthProvider.credential(localStorage.getItem('test-google-id')));
    return;
  }
  const p = new api.A.GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  await api.A.signInWithPopup(api.auth, p);
}

/** Saves first. If saving fails the local copy is kept, so nothing is lost. */
export async function signOut() {
  if (!api) return;
  await sync();
  const saved = state.status === 'saved';
  await api.A.signOut(api.auth);
  if (saved) { clearData(); localStorage.removeItem(OWNER); }
}
