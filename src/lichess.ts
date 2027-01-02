// Games from lichess. A player's whole list needs a lichess sign-in; the latest game and single games by link do not.
import { splitPgn } from './gamereview';

const HOST = 'https://lichess.org', KEY = 'tabiya-lichess', STEP = 'tabiya-lichess-step';
export interface LichessLogin { token: string; expires: number; user: string }

export function lichessLogin(): LichessLogin | null {
  try { const l = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return l?.expires > Date.now() ? l : null; } catch { return null; }
}

// lichess lets any site use its sign-in without registering first (OAuth with PKCE). No permissions are requested.
const here = () => location.origin + location.pathname;
const client = () => location.host + location.pathname;
const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64(crypto.getRandomValues(new Uint8Array(32)));

export async function connectLichess() {
  const verifier = random(), state = random();
  sessionStorage.setItem(STEP, JSON.stringify({ verifier, state }));
  const challenge = base64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  location.href = `${HOST}/oauth?${new URLSearchParams({ response_type: 'code', client_id: client(), redirect_uri: here(), code_challenge_method: 'S256', code_challenge: challenge, state })}`;
}

/** Runs when the site opens: finishes a sign-in that lichess has just sent back. Returns the user's name, or null when there is none. */
export async function finishLichess(): Promise<string | null> {
  const q = new URLSearchParams(location.search), saved = sessionStorage.getItem(STEP);
  if (!saved || !q.has('state') || !(q.has('code') || q.has('error'))) return null;
  sessionStorage.removeItem(STEP);
  const { verifier, state } = JSON.parse(saved);
  history.replaceState(null, '', `${location.pathname}#/game`);
  if (q.get('state') !== state || !q.has('code')) return null;
  const r = await fetch(`${HOST}/api/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code')!, code_verifier: verifier, redirect_uri: here(), client_id: client() }) });
  if (!r.ok) return null;
  const { access_token: token, expires_in } = await r.json();
  const me = await fetch(`${HOST}/api/account`, { headers: { Authorization: `Bearer ${token}` } });
  if (!me.ok) return null;
  const user: string = (await me.json()).username;
  localStorage.setItem(KEY, JSON.stringify({ token, expires: Date.now() + expires_in * 1000, user } satisfies LichessLogin));
  return user;
}

export function disconnectLichess() {
  const l = lichessLogin();
  localStorage.removeItem(KEY);
  if (l) void fetch(`${HOST}/api/token`, { method: 'DELETE', headers: { Authorization: `Bearer ${l.token}` } }).catch(() => {});
}

async function call(path: string, missing: string, token?: string) {
  let r: Response;
  try { r = await fetch(`${HOST}/${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }); } catch { throw new Error('Could not reach lichess. Check your connection and try again, or paste the PGN.'); }
  if (r.status === 401) { localStorage.removeItem(KEY); throw new Error('Your lichess sign-in has ended. Connect lichess again.'); }
  if (r.status === 404) throw new Error(missing);
  if (r.status === 429) throw new Error('lichess is limiting requests. Try again in a minute.');
  if (!r.ok) throw new Error(`lichess answered with an error (${r.status}).`);
  return splitPgn(await r.text());
}

export const lichessName = (text: string) => text.trim().replace(/^@/, '').replace(/^https?:\/\/lichess\.org\/@\//i, '').replace(/\/.*$/, '');

/** Recent games of any player when signed in to lichess, otherwise only the latest one. */
export async function lichessGames(name: string, max: number): Promise<string[]> {
  const u = lichessName(name), token = lichessLogin()?.token;
  if (!/^[\w-]{2,30}$/.test(u)) throw new Error('Enter a lichess username.');
  const none = 'lichess has no games for that username.';
  return token ? call(`api/games/user/${u}?max=${max}&clocks=true&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence`, none, token)
    : call(`api/user/${u}/current-game?clocks=true&evals=false`, none);
}

/** The game id in a lichess link, if the text is one. Links to a side or a move also work. */
export const lichessId = (text: string) => text.trim().match(/^(?:https?:\/\/)?lichess\.org\/(?:embed\/)?(?:game\/)?(?!training\b)(\w{8})(?:\w{4})?(?:[/#?].*)?$/)?.[1];
export const lichessGame = async (id: string) => (await call(`game/export/${id}?clocks=true&evals=false`, 'lichess has no game at that link.'))[0];
