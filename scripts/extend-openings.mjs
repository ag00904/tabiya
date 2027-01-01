// Plays every named opening line on until the opening is over and explains each move in neutral wording.
// Usage: extend-openings.mjs <popular.json> [shard/shards]
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { hash, posKey, slug } from '../src/chesslib.mjs';
import { createEngine } from './lib/engine.mjs';
import { loadPopular } from './lib/popular.mjs';
import { uci } from './lib/ideas.mjs';
import { notesByPosition, openingNotes } from './lib/notes.mjs';
import { readNotes } from './lib/courses-text.mjs';

const [popFile, shardArg = '0/1'] = process.argv.slice(2);
const [shard, shards] = shardArg.split('/').map(Number);
const NODES = 20000, FREE = 8000, LEAST = 12, MOST = 24;
const engine = createEngine(`${process.env.CACHE ?? '/tmp'}/openings-${shard}.jsonl`);
const popular = loadPopular(popFile);
const written = notesByPosition(readNotes());
const fams = new Map();
for (const f of 'abcde') for (const row of fs.readFileSync(`data/${f}.tsv`, 'utf8').trim().split('\n').slice(1)) {
  const [, name, pgn] = row.split('\t'), fam = slug(name.split(':')[0].split(',')[0].trim());
  fams.set(fam, [...(fams.get(fam) ?? []), pgn.split(' ').filter((t) => !/^\d+\.$/.test(t))]);
}
/** At most one knight or bishop per side is still at home. */
const out = (c) => ['w', 'b'].every((s) => ['b', 'c', 'f', 'g'].filter((f) => { const q = c.get(f + (s === 'w' ? 1 : 8)); return q?.color === s && 'nb'.includes(q.type); }).length <= 1);
fs.mkdirSync('generated/openings', { recursive: true });
// Big families first, dealt out so that the shards finish together.
const load = Array(shards).fill(0), mine = [];
for (const [fam, ls] of [...fams].sort((a, b) => b[1].length - a[1].length)) { const s = load.indexOf(Math.min(...load)); load[s] += ls.length; if (s === shard) mine.push([fam, ls]); }

for (const [fam, ls] of mine) {
  const texts = [], index = new Map(), lines = {};
  for (const start of ls) {
    const c = new Chess(), moves = [];
    for (const m of start) moves.push(c.move(m).san);
    while (moves.length < MOST && !c.isGameOver()) {
      const fen = c.fen(), e = await engine.evaluate(fen, NODES, 3), reply = uci(new Chess(fen), e[0].pv[0]), last = c.history({ verbose: true }).at(-1);
      // Stop once the name has been explained, both sides have their pieces out and nothing is being exchanged.
      if (moves.length >= Math.max(LEAST, start.length + 4) && !c.inCheck() && !last?.captured && !reply.captured && !reply.san.includes('+')
        && (out(c) || moves.length >= start.length + 10) && popular(posKey(fen)).n < 25) break;
      const ok = e.filter((l) => l.cp >= e[0].cp - 28).map((l) => uci(new Chess(fen), l.pv[0]).san);
      const pop = new Map(popular(posKey(fen)).moves.map((m) => [m.san, m.n]));
      const best = [...ok].sort((a, b) => (pop.get(b) ?? 0) - (pop.get(a) ?? 0))[0];
      moves.push(c.move((pop.get(best) ?? 0) >= 4 ? best : ok[0]).san);
    }
    const n = await openingNotes(moves, { texts, index }, { engine, popular, byPos: written, nodes: NODES, free: FREE });
    lines[hash(start.join(' '))] = { moves: moves.join(' '), n };
  }
  fs.writeFileSync(`generated/openings/${fam}.json`, JSON.stringify({ lines, texts }));
  console.log(fam, ls.length, texts.length, engine.searches);
}
console.log('finished');
engine.close();
