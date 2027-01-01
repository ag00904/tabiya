import { Chess } from 'chess.js';
import { Engine } from './engine';
import { whyBad } from './tactics.mjs';

let engine: Engine | null = null;

/** Explains why a move the student tried is not the one to play. Returns null when the engine is unavailable. */
export async function whyNot(fen: string, tried: string, wanted: string): Promise<string | null> {
  try {
    engine ??= new Engine(1);
    const c = new Chess(fen), me = c.turn() === 'w' ? 1 : -1;
    const score = async (san: string) => {
      const x = new Chess(fen); x.move(san);
      if (x.isCheckmate()) return { cp: 10000, mate: 0, pv: [] as string[], uci: '' };
      const [e] = await engine!.evaluate(x.fen(), 13), m = x.history({ verbose: true })[0];
      return { cp: (e?.cp ?? 0) * me, mate: e?.mate && e.mate * me < 0 ? Math.abs(e.mate) : 0, pv: e?.pv ?? [], uci: m.from + m.to + (m.promotion ?? '') };
    };
    const [a, b] = await Promise.all([score(tried), score(wanted)]), lost = b.cp - a.cp;
    if (lost <= 25) return `${tried} is a decent move too. This course builds its plans around another one.`;
    const bad = a.pv.length ? whyBad(fen, tried, { reply: a.pv, best: [b.uci, ...b.pv], mate: a.mate, loss: lost }) : null;
    if (a.mate && bad) return bad.text;
    const size = lost > 60 ? ` It leaves you about ${(Math.min(lost, 2000) / 100).toFixed(1)} pawns worse off than ${wanted}.` : ' It is playable, but gives away part of your position.';
    if (bad) return `${bad.text}${size}`;
    const c2 = new Chess(fen); c2.move(tried);
    const reply = a.pv[0] && c2.move({ from: a.pv[0].slice(0, 2), to: a.pv[0].slice(2, 4), promotion: a.pv[0][4] });
    return `${reply && lost > 60 ? `The strong answer to ${tried} is ${reply.color === 'b' ? '...' : ''}${reply.san}.` : ''}${size}`.trim();
  } catch { return null; }
}
