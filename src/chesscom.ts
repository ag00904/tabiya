// chess.com's public game data: no key and no login, any username works.
const BASE = 'https://api.chess.com/pub/player/';

export interface RawGame {
  url: string; pgn?: string; rules: string; time_class: string; end_time: number; rated?: boolean;
  white: { username: string; rating: number; result: string };
  black: { username: string; rating: number; result: string };
}
export interface Profile { username: string; avatar?: string; name?: string; url: string }

async function call<T>(url: string, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let r: Response;
    try { r = await fetch(url, { signal }); } catch (e) {
      if (signal?.aborted) throw e;
      throw new Error('Could not reach chess.com. Check your connection and try again.');
    }
    if (r.ok) return r.json();
    if (r.status === 404) throw new Error('No chess.com player has that username.');
    if (r.status === 429 && attempt < 4) { await new Promise((f) => setTimeout(f, 1500 * 2 ** attempt)); continue; }
    throw new Error(r.status === 429 ? 'chess.com is limiting requests. Try again in a minute.' : `chess.com answered with an error (${r.status}).`);
  }
}

export async function getProfile(username: string): Promise<Profile> {
  const u = username.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?chess\.com\/(member|players?)\//i, '').replace(/\/.*$/, '');
  if (!/^[\w-]{2,50}$/.test(u)) throw new Error('Enter a chess.com username, for example "hikaru".');
  const p = await call<{ username: string; avatar?: string; name?: string; url: string }>(BASE + u.toLowerCase());
  // The profile url keeps the capitals the player chose.
  return { username: p.url?.split('/').pop() || p.username, avatar: p.avatar, name: p.name, url: p.url };
}

/** Newest first. Months are requested one at a time, as chess.com asks. */
export async function getGames(username: string, want: number, classes: string[], signal?: AbortSignal, onProgress?: (n: number) => void): Promise<RawGame[]> {
  const { archives } = await call<{ archives: string[] }>(`${BASE}${username.toLowerCase()}/games/archives`, signal);
  const out: RawGame[] = [];
  for (const url of archives.reverse().slice(0, 36)) {
    const { games } = await call<{ games: RawGame[] }>(url, signal);
    out.push(...games.filter((g) => g.rules === 'chess' && g.pgn && classes.includes(g.time_class)).sort((a, b) => b.end_time - a.end_time));
    onProgress?.(Math.min(out.length, want));
    if (out.length >= want) break;
  }
  return out.slice(0, want);
}
