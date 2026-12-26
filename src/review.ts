import { Chess } from 'chess.js';
import { posKey } from './chesslib.mjs';
import { bookMoves, familyOf, fenAfter, lib, numbered, openingAt } from './data';
import { winPct, type Eval } from './engine';
import type { RawGame } from './chesscom';
import type { Leak, OpeningStat, Report, Side } from './types';

/** Plies studied per game: the first 12 moves of each side. */
export const OPENING_PLIES = 24;
/** Winning chances lost, in points. Smaller slips only count as a habit when they repeat. */
const CLEAR = 8, HABIT = 5;
/** Sound gambits give up a little on purpose in the first moves, so those need a clear loss. */
const isMistake = (loss: number, count: number, ply: number) => loss >= (ply < 6 ? 10 : count > 1 ? HABIT : CLEAR);

interface Game {
  url: string; side: Side; score: number; expected: number; rating: number; tc: string; end: number;
  moves: string[]; fens: string[]; family: string; opening: string; bookPly: number;
}

export function parseGame(raw: RawGame, username: string): Game | null {
  if (!raw.pgn || /\[SetUp "1"\]/.test(raw.pgn)) return null;
  const chess = new Chess();
  try { chess.loadPgn(raw.pgn.replace(/\{[^}]*\}/g, '')); } catch { return null; }
  const hist = chess.history({ verbose: true }).slice(0, OPENING_PLIES);
  if (hist.length < 6) return null;
  const side: Side = raw.white.username.toLowerCase() === username.toLowerCase() ? 'white' : 'black';
  const me = raw[side], opp = raw[side === 'white' ? 'black' : 'white'];
  const score = me.result === 'win' ? 1 : opp.result === 'win' ? 0 : 0.5;
  const fens = [hist[0].before, ...hist.map((m) => m.after)];
  let opening = '', bookPly = 0;
  fens.forEach((f, i) => {
    opening = openingAt(f)?.name ?? opening;
    if (lib.book.has(posKey(f))) bookPly = i;
  });
  return {
    url: raw.url, side, score, expected: 1 / (1 + 10 ** ((opp.rating - me.rating) / 400)), rating: me.rating, tc: raw.time_class,
    end: raw.end_time * 1000, moves: hist.map((m) => m.san), fens, family: opening ? familyOf(opening) : 'Uncommon opening',
    opening: opening || 'Uncommon opening', bookPly,
  };
}

export const uciToSan = (fen: string, uci: string[], max = 5) => {
  const c = new Chess(fen), out: string[] = [];
  for (const u of uci.slice(0, max)) {
    try { out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return out;
};

type Evaluate = (fen: string, depth: number) => Promise<Eval[]>;
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

function whiteCp(fen: string, e: Eval[]): number {
  if (e[0]) return e[0].cp;
  const c = new Chess(fen);
  return c.isCheckmate() ? (c.turn() === 'w' ? -10000 : 10000) : 0;
}

export async function reviewGames(raws: RawGame[], username: string, evaluate: Evaluate, onProgress: (done: number, total: number) => void): Promise<{ report: Report; games: Game[] }> {
  const games = raws.map((r) => parseGame(r, username)).filter((g): g is Game => !!g);
  if (!games.length) throw new Error('No standard games were found for these time controls. Try including more of them.');

  // Games share most opening positions, so each one is evaluated once.
  const unique = new Map<string, string>();
  for (const g of games) for (const f of g.fens) unique.set(posKey(f), f);
  const evals = new Map<string, { cp: number; pv: string[] }>();
  let done = 0;
  await Promise.all([...unique].map(async ([k, fen]) => {
    const e = await evaluate(fen, 12);
    evals.set(k, { cp: whiteCp(fen, e), pv: e[0]?.pv ?? [] });
    onProgress(++done, unique.size);
  }));
  const forSide = (cp: number, s: Side) => (s === 'white' ? winPct(cp) : 100 - winPct(cp));

  const leaks = new Map<string, Leak & { fen: string; after: string }>();
  const seen = new Map<string, number>();
  const perGame = games.map((g) => {
    let lost = 0, mine = 0, mistakes = 0;
    for (let i = g.side === 'white' ? 0 : 1; i < g.moves.length; i += 2) {
      const k = posKey(g.fens[i]), before = evals.get(k)!, after = evals.get(posKey(g.fens[i + 1]))!;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      const drop = Math.max(0, forSide(before.cp, g.side) - forSide(after.cp, g.side));
      lost += drop; mine++;
      if (drop < HABIT || !before.pv.length) continue;
      if (isMistake(drop, 1, i)) mistakes++;
      const id = `${k}:${g.moves[i]}`, l = leaks.get(id);
      if (l) { l.count++; if (l.urls.length < 5) l.urls.push(g.url); }
      else leaks.set(id, {
        key: id, side: g.side, path: g.moves.slice(0, i), played: g.moves[i], best: '', pv: [], loss: drop, count: 1, seen: 0,
        opening: g.opening, urls: [g.url], fen: g.fens[i], after: g.fens[i + 1],
      });
    }
    return { exit: forSide(evals.get(posKey(g.fens.at(-1)!))!.cp, g.side), acpl: lost / Math.max(1, mine), mistakes };
  });

  // Look deeper at the candidates before telling anyone a move is wrong.
  const weight = (l: Leak) => l.loss * (l.count ** 1.5);
  const top = [...leaks.values()].filter((l) => isMistake(l.loss, l.count, l.path.length)).sort((a, b) => weight(b) - weight(a)).slice(0, 30);
  const checked: Leak[] = [];
  await Promise.all(top.map(async (l) => {
    const [b, a] = await Promise.all([evaluate(l.fen, 16), evaluate(l.after, 16)]);
    const loss = forSide(whiteCp(l.fen, b), l.side) - forSide(whiteCp(l.after, a), l.side);
    const pv = uciToSan(l.fen, b[0]?.pv ?? []);
    if (!isMistake(loss + 1, l.count, l.path.length) || !pv.length || pv[0] === l.played) return;
    const { fen: _f, after: _a, ...rest } = l;
    checked.push({ ...rest, loss: Math.round(loss), best: pv[0], pv, seen: seen.get(l.key.split(':')[0]) ?? l.count });
  }));
  checked.sort((a, b) => weight(b) - weight(a));

  const groups = new Map<string, number[]>();
  games.forEach((g, i) => { const k = `${g.side}|${g.family}`; groups.set(k, [...(groups.get(k) ?? []), i]); });
  const openings: OpeningStat[] = [...groups].map(([k, idx]) => {
    const [side, family] = k.split('|') as [Side, string];
    const gs = idx.map((i) => games[i]);
    const vars = new Map<string, number>();
    gs.forEach((g) => vars.set(g.opening, (vars.get(g.opening) ?? 0) + 1));
    return {
      side, family, games: gs.length, wins: gs.filter((g) => g.score === 1).length, draws: gs.filter((g) => g.score === 0.5).length,
      losses: gs.filter((g) => g.score === 0).length, score: avg(gs.map((g) => g.score)), expected: avg(gs.map((g) => g.expected)),
      exit: Math.round(avg(idx.map((i) => perGame[i].exit))), bookPly: avg(gs.map((g) => g.bookPly)),
      mistakes: idx.reduce((s, i) => s + perGame[i].mistakes, 0), variations: [...vars].sort((a, b) => b[1] - a[1]).slice(0, 4),
    };
  }).sort((a, b) => b.games - a.games);

  const sideStat = (s: Side) => {
    const idx = games.map((g, i) => (g.side === s ? i : -1)).filter((i) => i >= 0);
    return {
      games: idx.length, score: avg(idx.map((i) => games[i].score)), exit: Math.round(avg(idx.map((i) => perGame[i].exit))),
      accuracy: Math.round(Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * avg(idx.map((i) => perGame[i].acpl))) - 3.1669))),
    };
  };
  const ratings: Record<string, number> = {};
  for (const g of games) ratings[g.tc] ??= g.rating;
  const times = games.map((g) => g.end);
  return {
    games,
    report: {
      username, created: Date.now(), games: games.length, from: Math.min(...times), to: Math.max(...times), ratings,
      rating: Math.round(avg(games.slice(0, 20).map((g) => g.rating))), sides: { white: sideStat('white'), black: sideStat('black') },
      openings, leaks: checked.slice(0, 15), bookPly: avg(games.map((g) => g.bookPly)), lastGame: games[0].url, classes: [...new Set(games.map((g) => g.tc))],
    },
  };
}

export type ReviewedGame = Game;
export const leakTitle = (l: Leak) => `${numbered([l.played], l.path.length)} in the ${l.opening}`;

/** The book move most worth mentioning at a leak, when theory has one. */
export const theoryAt = (l: Leak) => bookMoves(fenAfter(l.path)).map((m) => m.san);
