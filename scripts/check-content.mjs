// Checks every move the courses teach with a native Stockfish: a quick look first, then a deep one where something seems off.
// Usage: check-content.mjs [centipawns] [shard/shards] [course,course]   (CACHE=<folder> reuses searches from extend-courses)
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { posKey } from '../src/chesslib.mjs';
import { createEngine } from './lib/engine.mjs';

const limit = +(process.argv[2] ?? 50), [shard, shards] = (process.argv[3] ?? '0/1').split('/').map(Number);
const engine = createEngine(`${process.env.CACHE ?? '/tmp'}/engine-${shard}.jsonl`);
const QUICK = 60000, DEEP = 1000000;
const loss = async (before, after, nodes) => {
  if (after.isCheckmate()) return 0;
  const [a, b] = [(await engine.evaluate(before, nodes, nodes === QUICK ? 3 : 1))[0], after.isGameOver() ? { cp: 0 } : (await engine.evaluate(after.fen(), nodes === QUICK ? 20000 : nodes, 1))[0]];
  return { drop: a.cp + b.cp, was: a.cp, best: a.pv.slice(0, 3).join(' ') };
};
let checked = 0, deep = 0, flagged = 0;
const courses = JSON.parse(fs.readFileSync('public/data/courses.json')).filter((c, i) => (process.argv[4] ? process.argv[4].split(',').includes(c.id) : i % shards === shard));
for (const c of courses) {
  const seen = new Set();
  for (const l of c.lines) {
    const chess = new Chess();
    for (const [i, san] of l.moves.split(' ').entries()) {
      const fen = chess.fen(), k = posKey(fen) + san;
      chess.move(san);
      if ((i % 2 === 0) !== (c.side === 'white') || seen.has(k)) continue;
      seen.add(k); checked++;
      if (((await loss(fen, chess, QUICK)).drop ?? 0) < limit * 0.6) continue;
      deep++;
      const d = await loss(fen, chess, DEEP);
      // Giving back part of a won position is not a problem worth reporting.
      if (d.drop >= limit && d.was - d.drop < 200) { flagged++; console.log(`${l.id} ${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${san} loses ${d.drop} (${d.was} -> ${d.was - d.drop}), best ${d.best}`); }
    }
  }
}
console.log(`${flagged} flagged, ${checked} moves checked, ${deep} of them deeply`);
engine.close();
