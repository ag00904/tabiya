// Plays every named opening line on to about 12 moves and explains each move in neutral wording.
// Usage: extend-openings.mjs <popular.json> [shard/shards]
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { hash, posKey, slug } from '../src/chesslib.mjs';
import { createEngine } from './lib/engine.mjs';
import { loadPopular } from './lib/popular.mjs';
import { idea, label, uci } from './lib/ideas.mjs';
import { readNotes } from './lib/courses-text.mjs';

const [popFile, shardArg = '0/1'] = process.argv.slice(2);
const [shard, shards] = shardArg.split('/').map(Number);
const NODES = 20000, FREE = 8000, DEPTH = 24;
const engine = createEngine(`${process.env.CACHE ?? '/tmp'}/openings-${shard}.jsonl`);
const popular = loadPopular(popFile);
const written = new Map(readNotes().map(({ moves, note }) => { const c = new Chess(); moves.slice(0, -1).forEach((m) => c.move(m)); return [`${posKey(c.fen())} ${moves.at(-1)}`, note]; }));
const fams = new Map();
for (const f of 'abcde') for (const row of fs.readFileSync(`data/${f}.tsv`, 'utf8').trim().split('\n').slice(1)) {
  const [, name, pgn] = row.split('\t'), fam = slug(name.split(':')[0].split(',')[0].trim());
  fams.set(fam, [...(fams.get(fam) ?? []), pgn.split(' ').filter((t) => !/^\d+\.$/.test(t))]);
}
fs.mkdirSync('generated/openings', { recursive: true });
// Big families first, dealt out so that the shards finish together.
const load = Array(shards).fill(0), mine = [];
for (const [fam, ls] of [...fams].sort((a, b) => b[1].length - a[1].length)) { const s = load.indexOf(Math.min(...load)); load[s] += ls.length; if (s === shard) mine.push([fam, ls]); }

for (const [fam, ls] of mine) {
  const texts = [], index = new Map(), lines = {};
  for (const start of ls) {
    const c = new Chess(), moves = [];
    for (const m of start) moves.push(c.move(m).san);
    while (moves.length < DEPTH && !c.isGameOver()) {
      const fen = c.fen(), e = await engine.evaluate(fen, NODES, 3);
      const ok = e.filter((l) => l.cp >= e[0].cp - 28).map((l) => uci(new Chess(fen), l.pv[0]).san);
      const pop = new Map(popular(posKey(fen)).moves.map((m) => [m.san, m.n]));
      const best = [...ok].sort((a, b) => (pop.get(b) ?? 0) - (pop.get(a) ?? 0))[0];
      moves.push(c.move((pop.get(best) ?? 0) >= 4 ? best : ok[0]).san);
    }
    const n = [], b = new Chess();
    let prev = null;
    for (const san of moves) {
      const fen = b.fen(), k = `${posKey(fen)} ${san}`;
      const m = b.move(san);
      if (!index.has(k)) {
        const top = (await engine.evaluate(fen, NODES, 3))[0], after = b.isGameOver() ? null : (await engine.evaluate(b.fen(), NODES, 3))[0];
        const o = { you: null, prev, after, loss: after ? Math.max(0, top.cp + after.cp) : 0, punish: after?.pv };
        if (after && !b.inCheck()) {
          const f = b.fen().split(' '); f[1] = m.color; f[3] = '-';
          const x = new Chess(f.join(' '));
          if (!x.isGameOver() && !x.inCheck()) {
            const t = (await engine.evaluate(x.fen(), FREE, 1))[0], tm = t && uci(x, t.pv[0]);
            if (tm && t.cp + after.cp > 160 && (tm.captured || t.cp > 9000)) o.ownThreat = { to: tm.to, label: tm.san.includes('#') ? `mate with ${label(tm)}` : label(tm) };
          }
        }
        index.set(k, texts.push(written.get(k) ?? idea(fen, san, o)) - 1);
      }
      n.push(index.get(k)); prev = m;
    }
    lines[hash(start.join(' '))] = { moves: moves.join(' '), n };
  }
  fs.writeFileSync(`generated/openings/${fam}.json`, JSON.stringify({ lines, texts }));
  console.log(fam, ls.length, texts.length, engine.searches);
}
console.log('finished');
engine.close();
