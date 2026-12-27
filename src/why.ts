import { Chess } from 'chess.js';
import { Engine } from './engine';
import { numbered } from './data';

let engine: Engine | null = null;
const NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };

/** Explains why a move the student tried is not the one to play. Returns null when the engine is unavailable. */
export async function whyNot(fen: string, tried: string, wanted: string, ply: number): Promise<string | null> {
  try {
    engine ??= new Engine(1);
    const c = new Chess(fen), me = c.turn() === 'w' ? 1 : -1;
    const score = async (san: string) => {
      const x = new Chess(fen); x.move(san);
      if (x.isCheckmate()) return { cp: 10000, line: [] as string[], took: null, x };
      const [e] = await engine!.evaluate(x.fen(), 13);
      if (!e) return { cp: 0, line: [], took: null, x };
      const line: string[] = [], y = new Chess(x.fen());
      let took: string | null = null;
      for (const u of e.pv.slice(0, 3)) {
        const m = y.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
        if (!line.length && m.captured) took = `takes the ${NAME[m.captured]} on ${m.to}`;
        line.push(m.san);
      }
      return { cp: e.cp * me, line, took, x };
    };
    const [a, b] = await Promise.all([score(tried), score(wanted)]);
    const lost = b.cp - a.cp, reply = a.line[0] && numbered([a.line[0]], ply + 1);
    if (a.cp < -9000 && reply) return `${tried} allows a forced mate, starting with ${reply}.`;
    if (lost > 60 && reply) return `${tried} runs into ${reply}${a.took ? `, which ${a.took}` : ''}. It leaves you about ${(Math.min(lost, 2000) / 100).toFixed(1)} pawns worse off than the best move.`;
    if (lost > 25) return `${tried} is playable but gives away part of your advantage.`;
    return `${tried} is a decent move too. This course builds its plans around another one.`;
  } catch { return null; }
}
