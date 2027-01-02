import { Chess } from 'chess.js';
import { hash, posKey } from './chesslib.mjs';
import { lib, openingAt } from './data';
import type { Engine, Eval } from './engine';
import { commentary, type Commentary } from './commentary.mjs';
import { rateGame, type MoveClass, type Rated } from './rate.mjs';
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
  ...g, evals, book: g.fens.map((f) => lib.book.has(posKey(f))), ratings: { white: g.info.white.elo, black: g.info.black.elo },
});

const compact = (lines: Eval[]): SavedLine[] => lines.filter(Boolean).map(({ cp, mate, pv }) => ({ cp, mate, pv: pv.slice(0, 10) }));

/** What the engine has already said about a position, by FEN. */
export type Known = Map<string, { lines: SavedLine[]; deep: boolean }>;

/** Evaluates the positions from one half-move on, then looks deeper at the moments the verdict depends on. */
export async function analyseGame(g: ParsedGame, engine: Engine, depth: number, onProgress: (done: number, total: number, checking: boolean) => void = () => {}, known: Known = new Map(), from = 0, live = () => true): Promise<SavedLine[][]> {
  const nodes = Math.round(7e5 * 2 ** ((depth - 16) / 2)), all = () => g.fens.map((f) => known.get(f)?.lines ?? []);
  const look = async (todo: number[], deep: boolean) => {
    let done = 0;
    await Promise.all(todo.map(async (i) => {
      const lines = compact(await engine.evaluate(g.fens[i], deep ? depth + 4 : depth, 2, undefined, deep ? 2 * nodes : nodes));
      if (!live()) throw new Error('Stopped');
      known.set(g.fens[i], { lines, deep });
      onProgress(++done, todo.length, deep);
    }));
  };
  const indexes = g.fens.map((_, i) => i).slice(from), part = { ...g, fens: g.fens.slice(from), sans: g.sans.slice(from), ucis: g.ucis.slice(from), offset: g.offset + from };
  await look(indexes.filter((i) => !known.has(g.fens[i])), false);
  // Both sides of a move need the same depth, or the difference in depth looks like a mistake. A second look can put
  // the blame on a neighbouring move, so this repeats until every verdict rests on two deep evaluations.
  for (let round = 0; round < 6; round++) {
    const again = new Set<number>(), r = rate(part, all().slice(from));
    r.moves.forEach((m, i) => { if (Math.abs(r.chances[i + 1] - r.chances[i]) >= 4 || m.cls === 'brilliant' || m.cls === 'great') for (const k of [from + i, from + i + 1]) if (!known.get(g.fens[k])!.deep) again.add(k); });
    if (!again.size) break;
    await look([...again], true);
  }
  return all();
}

/** The game up to a position, continued with other moves. */
export function branchOf(g: ParsedGame, at: number, moves: string[]): ParsedGame {
  const chess = new Chess(g.fens[0]);
  for (const m of [...g.sans.slice(0, at), ...moves]) chess.move(m);
  const added = chess.history({ verbose: true }).slice(at), fens = [...g.fens.slice(0, at + 1), ...added.map((m) => m.after)];
  let opening = g.opening[at];
  return {
    ...g, fens, sans: [...g.sans.slice(0, at), ...added.map((m) => m.san)], ucis: [...g.ucis.slice(0, at), ...added.map((m) => m.from + m.to + (m.promotion ?? ''))],
    squares: [...g.squares.slice(0, at), ...added.map((m): [string, string] => [m.from, m.to])], clocks: g.clocks.slice(0, at),
    drawn: !chess.isCheckmate() && (chess.isDraw() || chess.isThreefoldRepetition()),
    opening: [...g.opening.slice(0, at + 1), ...added.map((m) => (opening = openingAt(m.after) ?? opening))],
  };
}

export const LABEL: Record<MoveClass, string> = {
  brilliant: 'Brilliant', great: 'Great', best: 'Best', excellent: 'Excellent', good: 'Good', book: 'Book', forced: 'Forced', inaccuracy: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder',
};
export const GLYPH: Record<MoveClass, string> = { brilliant: '!!', great: '!', best: '★', excellent: '✓', good: '·', book: '≡', forced: '→', inaccuracy: '?!', mistake: '?', blunder: '??' };
export const CLASSES = Object.keys(LABEL) as MoveClass[];
export const comment = (g: ParsedGame, r: Rated, evals: SavedLine[][], i: number): Commentary => commentary(g, r, evals, i, lib.ideas);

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
