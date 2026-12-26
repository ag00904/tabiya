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
      throw new Error('Could not reach chess.com. Check your connection and try again, or use a PGN file of your games.');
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

/** Reads a PGN file downloaded from chess.com, for when its API cannot be reached. */
export function gamesFromPgn(text: string, username: string): RawGame[] {
  const me = username.trim().toLowerCase();
  return text.replace(/\r/g, '').split(/\n(?=\[Event )/).flatMap((pgn): RawGame[] => {
    const tag = (k: string) => pgn.match(new RegExp(`\\[${k} "([^"]*)"\\]`))?.[1] ?? '';
    const white = tag('White'), black = tag('Black'), result = tag('Result');
    if ((white.toLowerCase() !== me && black.toLowerCase() !== me) || /960/.test(tag('Variant'))) return [];
    const tc = tag('TimeControl'), [base, inc] = tc.split('+').map(Number), secs = base + 40 * (inc || 0);
    const time_class = tc.includes('/') ? 'daily' : secs < 180 ? 'bullet' : secs < 600 ? 'blitz' : 'rapid';
    const day = (tag('EndDate') || tag('UTCDate') || tag('Date')).replace(/\./g, '-');
    const end = Date.parse(`${day}T${(tag('EndTime') || '12:00:00').slice(0, 8).padStart(8, '0')}Z`) || Date.parse(day) || Date.now();
    const player = (name: string, elo: string, won: string) => ({ username: name, rating: +elo || 1500, result: result === won ? 'win' : result === '1/2-1/2' ? 'agreed' : 'lose' });
    return [{ url: tag('Link') || tag('Site'), pgn, rules: 'chess', time_class, end_time: end / 1000, white: player(white, tag('WhiteElo'), '1-0'), black: player(black, tag('BlackElo'), '0-1') }];
  }).sort((a, b) => b.end_time - a.end_time);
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
