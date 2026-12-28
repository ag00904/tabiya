import { Chess } from 'chess.js';
import { hash, posKey } from './chesslib.mjs';
import { lib, numbered, openingAt } from './data';
import type { Engine, Eval } from './engine';
import { explain } from './explain';
import { rateGame, sacrifice, type MoveClass, type Rated } from './rate.mjs';
import { uciToSan } from './review';
import type { Side } from './types';

export interface Player { name: string; elo?: number }
export interface GameInfo { id: string; pgn: string; white: Player; black: Player; result: string; date: string; speed: string; link: string }
export interface ParsedGame {
  info: GameInfo; fens: string[]; sans: string[]; ucis: string[]; squares: [string, string][];
  /** Time left after each move, as written in the PGN. */
  clocks: (string | null)[];
  /** Half-moves played before the first one, for games that start from a set position. */
  offset: number;
  drawn: boolean; opening: ({ eco: string; name: string } | null)[];
}
export interface SavedLine { cp: number; mate: number | null; pv: string[] }
export interface SavedReview { info: GameInfo; side: Side; depth: number; full: boolean; at: number; evals: SavedLine[][] }

const tag = (pgn: string, k: string) => { const v = pgn.match(new RegExp(`\\[${k} "([^"]*)"\\]`))?.[1]; return v && v !== '?' ? v : ''; };

export const splitPgn = (text: string) => text.replace(/\r/g, '').trim().split(/\n\s*(?=\[Event )/).map((x) => x.trim()).filter(Boolean);

function speedOf(tc: string) {
  if (!tc || tc === '-') return '';
  if (tc.includes('/')) return 'daily';
  const [base, inc] = tc.split('+').map(Number), secs = base + 40 * (inc || 0);
  return secs < 180 ? 'bullet' : secs < 600 ? 'blitz' : secs < 1800 ? 'rapid' : secs ? 'classical' : '';
}

export function infoOf(pgn: string): GameInfo {
  const t = (k: string) => tag(pgn, k), site = t('Site');
  const player = (k: 'White' | 'Black'): Player => ({ name: t(k) || k, elo: +t(`${k}Elo`) || undefined });
  return {
    id: hash(pgn.trim()), pgn: pgn.trim(), white: player('White'), black: player('Black'), result: t('Result') || '*',
    date: (t('UTCDate') || t('Date')).replace(/\?/g, '').replace(/\.+$/, '').replace(/\./g, '-'), speed: speedOf(t('TimeControl')), link: [t('Link'), site].find((x) => /^https:\/\//.test(x)) ?? '',
  };
}

export function parseGameText(pgn: string): ParsedGame {
  if (/960|fischerandom|crazyhouse|atomic|antichess|horde|bughouse|king of the hill|three-check|racing kings/i.test(tag(pgn, 'Variant'))) throw new Error('Only standard chess games can be reviewed.');
  const chess = new Chess();
  let comments = true;
  try { chess.loadPgn(pgn); } catch {
    comments = false;
    try { chess.loadPgn(pgn.replace(/\{[^}]*\}/g, '')); } catch (e) { throw new Error(`This is not a PGN the site can read. ${(e as Error).message.split('\n')[0]}`); }
  }
  const hist = chess.history({ verbose: true });
  if (!hist.length) throw new Error('This game has no moves.');
  const notes = new Map(comments ? chess.getComments().map((c) => [c.fen, c.comment ?? '']) : []);
  const fens = [hist[0].before, ...hist.map((m) => m.after)];
  let opening: ParsedGame['opening'][number] = null;
  const [, turn, , , , full] = fens[0].split(' ');
  return {
    info: infoOf(pgn), fens, sans: hist.map((m) => m.san), ucis: hist.map((m) => m.from + m.to + (m.promotion ?? '')), squares: hist.map((m) => [m.from, m.to]),
    clocks: hist.map((m) => notes.get(m.after)?.match(/\[%clk (\d+:\d+:\d+)/)?.[1].replace(/^0:0?/, '') ?? null),
    offset: (+full - 1) * 2 + (turn === 'b' ? 1 : 0),
    drawn: !chess.isCheckmate() && (chess.isDraw() || chess.isThreefoldRepetition()),
    opening: fens.map((f) => (opening = openingAt(f) ?? opening)),
  };
}

export const rate = (g: ParsedGame, evals: SavedLine[][]): Rated => rateGame({
  ...g, evals, book: g.offset ? [] : g.fens.map((f) => lib.book.has(posKey(f))), ratings: { white: g.info.white.elo, black: g.info.black.elo },
});

const compact = (lines: Eval[]): SavedLine[] => lines.filter(Boolean).map(({ cp, mate, pv }) => ({ cp, mate, pv: pv.slice(0, 10) }));

/** Evaluates every position, then looks deeper at the moments the verdict depends on. */
export async function analyseGame(g: ParsedGame, engine: Engine, depth: number, onProgress: (done: number, total: number, checking: boolean) => void): Promise<SavedLine[][]> {
  const evals: SavedLine[][] = [], nodes = Math.round(7e5 * 2 ** ((depth - 16) / 2));
  let done = 0;
  await Promise.all(g.fens.map(async (f, i) => {
    evals[i] = compact(await engine.evaluate(f, depth, 2, undefined, nodes));
    onProgress(++done, g.fens.length, false);
  }));
  // Both sides of a move need the same depth, or the difference in depth looks like a mistake. A second look can put
  // the blame on a neighbouring move, so this repeats until every verdict rests on two deep evaluations.
  const deep = new Set<number>();
  for (let round = 0; round < 6; round++) {
    const again = new Set<number>();
    const r = rate(g, evals);
    r.moves.forEach((m, i) => { if (Math.abs(r.chances[i + 1] - r.chances[i]) >= 4 || m.cls === 'brilliant' || m.cls === 'great') for (const k of [i, i + 1]) if (!deep.has(k)) again.add(k); });
    if (!again.size) break;
    done = 0;
    await Promise.all([...again].map(async (i) => {
      deep.add(i);
      evals[i] = compact(await engine.evaluate(g.fens[i], depth + 4, 2, undefined, 2 * nodes));
      onProgress(++done, again.size, true);
    }));
  }
  return evals;
}

export const LABEL: Record<MoveClass, string> = {
  brilliant: 'Brilliant', great: 'Great', best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book', forced: 'Forced', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder',
};
export const GLYPH: Record<MoveClass, string> = { brilliant: '!!', great: '!', best: '★', excellent: '✓', good: '·', book: '≡', forced: '→', inaccuracy: '?!', mistake: '?', blunder: '??' };
export const CLASSES = Object.keys(LABEL) as MoveClass[];
const PIECE: Record<string, string> = { n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };

/** What to tell the player about a move, in one or two sentences. */
export function comment(g: ParsedGame, r: Rated, evals: SavedLine[][], i: number): string {
  const { cls, white } = r.moves[i], san = g.sans[i], sign = white ? 1 : -1, ply = g.offset + i;
  const before = evals[i]?.[0], after = evals[i + 1]?.[0];
  const best = before ? uciToSan(g.fens[i], before.pv, 5) : [], reply = after ? uciToSan(g.fens[i + 1], after.pv, 4) : [];
  const mateBefore = before?.mate && before.mate * sign > 0 ? Math.abs(before.mate) : 0;
  const mateAgainst = after?.mate && after.mate * sign < 0 ? Math.abs(after.mate) : 0;
  const idea = explain(g.fens[i], san, g.sans[i - 1]);
  if (san.endsWith('#')) return 'Checkmate.';
  if (cls === 'book') return `${idea} This is known theory${g.opening[i + 1] ? `: ${g.opening[i + 1]!.name}` : ''}.`;
  if (cls === 'forced') return 'The only legal move.';
  if (cls === 'brilliant') {
    const s = sacrifice(g.fens[i], san)!;
    return `Offers the ${PIECE[s.piece]} on ${s.square}, and it works. ${reply.length > 1 ? `The engine expects ${numbered(reply, ply + 1)}.` : ''}`;
  }
  if (cls === 'great') { const other = evals[i][1] && uciToSan(g.fens[i], evals[i][1].pv, 1)[0]; return `The one strong move here. ${idea}${other ? ` The next best, ${other}, is much weaker.` : ''}`; }
  if (cls === 'best' || cls === 'excellent' || cls === 'good') return cls === 'best' || !best.length || best[0] === san ? idea : `${idea} ${best[0]} was slightly better.`;
  const out: string[] = [];
  if (g.drawn && i === g.sans.length - 1) out.push('This lets the game end in a draw.');
  else if (mateBefore && !(after?.mate && after.mate * sign > 0)) out.push(`This misses a forced mate in ${mateBefore}.`);
  else if (mateAgainst) out.push(`This allows a forced mate in ${mateAgainst}, starting with ${numbered(reply.slice(0, 1), ply + 1)}.`);
  else if (reply.length) {
    const c = new Chess(g.fens[i + 1]), m = c.move(reply[0]);
    out.push(`This allows ${numbered(reply.slice(0, 1), ply + 1)}${m.captured && m.captured !== 'p' ? `, which takes the ${PIECE[m.captured]} on ${m.to}` : ''}.`);
  }
  if (best.length && best[0] !== san) out.push(`Better was ${numbered(best, ply)}`);
  return out.join(' ').replace(/([^.])$/, '$1.');
}

// ---- saved reviews, kept in this browser only
const KEY = 'tabiya-games', KEEP = 40;
export function savedReviews(): SavedReview[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
}
function write(list: SavedReview[]) {
  for (let keep = list.slice(0, KEEP); ; keep = keep.slice(0, -5)) {
    try { localStorage.setItem(KEY, JSON.stringify(keep)); return; } catch { if (keep.length <= 1) return; }
  }
}
export const saveReview = (r: SavedReview) => write([r, ...savedReviews().filter((x) => x.info.id !== r.info.id)]);
export const forgetReview = (id: string) => write(savedReviews().filter((x) => x.info.id !== id));

// ---- lichess
async function lichess(path: string, missing: string) {
  let r: Response;
  try { r = await fetch(`https://lichess.org/${path}`); } catch { throw new Error('Could not reach lichess. Check your connection and try again, or paste the PGN.'); }
  if (r.status === 404) throw new Error(missing);
  if (r.status === 429) throw new Error('lichess is limiting requests. Try again in a minute.');
  if (!r.ok) throw new Error(`lichess answered with an error (${r.status}).`);
  return splitPgn(await r.text());
}
export function lichessGames(user: string, max: number) {
  const u = user.trim().replace(/^@/, '').replace(/^https?:\/\/lichess\.org\/@\//i, '').replace(/\/.*$/, '');
  if (!/^[\w-]{2,30}$/.test(u)) return Promise.reject(new Error('Enter a lichess username.'));
  return lichess(`api/games/user/${u}?max=${max}&clocks=true&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence`, 'No lichess player has that username.');
}
/** The game id in a lichess link, if the text is one. Links to a side or a move also work. */
export const lichessId = (text: string) => text.trim().match(/^(?:https?:\/\/)?lichess\.org\/(?!@|study|api|tournament|training)(\w{8})(?:\w{4})?(?:[/#?].*)?$/)?.[1];
export const lichessGame = async (id: string) => (await lichess(`game/export/${id}?clocks=true`, 'lichess has no game at that link.'))[0];
