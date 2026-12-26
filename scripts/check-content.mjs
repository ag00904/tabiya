// Runs every course position through Stockfish and reports moves for the trained side that lose ground.
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { createRequire } from 'node:module';
import { posKey } from '../src/chesslib.mjs';
const require = createRequire(import.meta.url);
const depth = +(process.argv[2] ?? 15), limit = +(process.argv[3] ?? 70);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
let wake, cp = 0, pv = '';
const sf = require('stockfish')('lite-single', (l) => {
  const m = l.match(/score (cp|mate) (-?\d+).* pv (.+)/);
  if (m) { cp = m[1] === 'cp' ? +m[2] : Math.sign(+m[2])  * 10000; pv = m[3]; }
  if (l.startsWith('bestmove')) wake?.();
});
await new Promise((r) => setTimeout(r, 1500));
const cache = new Map();
async function evalFen(fen) {
  const k = posKey(fen);
  if (cache.has(k)) return cache.get(k);
  const c = new Chess(fen);
  let r;
  if (c.isCheckmate()) r = { w: c.turn() === 'w' ? -10000 : 10000, pv: '' };
  else {
    await new Promise((res) => { wake = res; sf.processCommand(`position fen ${fen}`); sf.processCommand(`go depth ${depth}`); });
    r = { w: c.turn() === 'w' ? cp : -cp, pv };
  }
  cache.set(k, r);
  return r;
}
let flagged = 0;
for (const c of JSON.parse(fs.readFileSync('public/data/courses.json')).filter((_, i) => i % shards === shard))
  for (const l of c.lines) {
    const chess = new Chess(), s = c.side === 'white' ? 1 : -1;
    let prev = await evalFen(chess.fen());
    for (let i = 0; i < l.moves.length; i++) {
      const mine = (i % 2 === 0) === (c.side === 'white');
      chess.move(l.moves[i]);
      const cur = await evalFen(chess.fen());
      const loss = (prev.w - cur.w) * s;
      if (mine && loss > limit) { flagged++; console.log(`${l.id} ${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${l.moves[i]} loses ${loss} (${prev.w * s} -> ${cur.w * s}), best ${prev.pv.split(' ').slice(0, 5).join(' ')}`); }
      if (!mine && l.puzzleFrom === i + 1 && -loss < 60) console.log(`${l.id} "${l.moves[i]}?" only costs ${-loss}`);
      prev = cur;
    }
    if (prev.w * s < -60) console.log(`${l.id} ends at ${prev.w * s}`);
  }
console.log(`${flagged} flagged, ${cache.size} positions`);
process.exit(0);
