import { Chess } from 'chess.js';
import { Engine } from './engine';
import { whyBad } from './tactics.mjs';

let engine: Engine | null = null;
/** A move this close to the best one, in centipawns, is as good. */
const CLOSE = 30;
/** The node limit makes each search start from an empty memory, so the same move always gets the same verdict. */
const look = (fen: string, lines = 1) => (engine ??= new Engine(1)).evaluate(fen, 13, lines, undefined, 2_000_000);
const sanOf = (fen: string, m: string) => new Chess(fen).move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }).san;

interface Score { cp: number; mate: number; pv: string[]; uci: string }
/** What a move is worth for the side that plays it. */
async function score(fen: string, san: string): Promise<Score> {
  const x = new Chess(fen), me = x.turn() === 'w' ? 1 : -1;
  x.move(san);
  if (x.isCheckmate()) return { cp: 10000, mate: 0, pv: [], uci: '' };
  const [e] = await look(x.fen()), m = x.history({ verbose: true })[0];
  return { cp: (e?.cp ?? 0) * me, mate: e?.mate && e.mate * me < 0 ? Math.abs(e.mate) : 0, pv: e?.pv ?? [], uci: m.from + m.to + (m.promotion ?? '') };
}

/** Says what is wrong with a move that gives something away. `than` names what it is compared with. */
function fault(fen: string, tried: string, a: Score, b: Score, than: string): string {
  const lost = b.cp - a.cp;
  const bad = a.pv.length ? whyBad(fen, tried, { reply: a.pv, best: [b.uci, ...b.pv], mate: a.mate, loss: lost }) : null;
  if (a.mate && bad) return bad.text;
  const size = lost > 60 ? ` It leaves you about ${(Math.min(lost, 2000) / 100).toFixed(1)} pawns worse off than ${than}.` : ' It is playable, but gives away part of your position.';
  if (bad) return `${bad.text}${size}`;
  const c = new Chess(fen); c.move(tried);
  const reply = a.pv[0] && c.move({ from: a.pv[0].slice(0, 2), to: a.pv[0].slice(2, 4), promotion: a.pv[0][4] });
  return `${reply && lost > 60 ? `The strong answer to ${tried} is ${reply.color === 'b' ? '...' : ''}${reply.san}.` : ''}${size}`.trim();
}

/** Explains why a move the student tried is not the one to play. Returns null when the engine is unavailable. */
export async function whyNot(fen: string, tried: string, wanted: string): Promise<{ fine: boolean; text: string } | null> {
  try {
    const [a, b] = await Promise.all([score(fen, tried), score(fen, wanted)]);
    if (b.cp - a.cp <= CLOSE) return { fine: true, text: `${tried} is a good move too, so it does not count as a slip. This course builds its plans around another one.` };
    return { fine: false, text: fault(fen, tried, a, b, wanted) };
  } catch { return null; }
}

/**
 * The good moves of a position: the `sure` ones, plus the `named` ones the engine agrees with, as names are also given to mistakes.
 * An opening can be doubtful as a whole, so with `keep` the best named one always counts. Where nothing is known, the engine's own choices are used.
 */
export async function goodOf(fen: string, sure: string[], named: string[], keep: boolean): Promise<string[]> {
  if (!named.length && sure.length) return sure;
  try {
    const me = fen.split(' ')[1] === 'w' ? 1 : -1;
    const [tops, ...all] = await Promise.all([look(fen, 4), ...named.map((m) => score(fen, m))]);
    const most = Math.max(...all.map((s) => s.cp)), best = Math.max(most, (tops[0]?.cp ?? -Infinity) * me);
    const good = [...sure, ...named.filter((_, i) => best - all[i].cp <= CLOSE || (keep && !sure.length && all[i].cp === most))];
    return good.length ? good : tops.filter((t) => best - t.cp * me <= CLOSE).map((t) => sanOf(fen, t.pv[0]));
  } catch { return sure.length ? sure : named; }
}

/** The best move of a position and what it is worth for White. Null without an engine. */
export async function bestReply(fen: string): Promise<{ san: string; cp: number } | null> {
  try { const [e] = await look(fen); return e ? { san: sanOf(fen, e.pv[0]), cp: e.cp } : null; } catch { return null; }
}

/** Judges a move that is in none of the lines, without giving away what the lines play. Null when the engine is unavailable. */
export async function judge(fen: string, tried: string, good: string[]): Promise<{ fine: boolean; text: string } | null> {
  try {
    const [a, ...rest] = await Promise.all([tried, ...good.slice(0, 3)].map((m) => score(fen, m)));
    const b = rest.reduce((x, y) => (y.cp > x.cp ? y : x));
    return b.cp - a.cp <= CLOSE ? { fine: true, text: '' } : { fine: false, text: fault(fen, tried, a, b, 'the best move') };
  } catch { return null; }
}
