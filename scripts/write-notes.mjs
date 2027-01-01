// Writes every note in generated/ again without changing a line. Run it after editing content/notes.txt or src/ideas.mjs.
// Usage: write-notes.mjs <popular.json> [shard/shards] [course or opening ids, separated by commas]
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { posKey } from '../src/chesslib.mjs';
import { createEngine } from './lib/engine.mjs';
import { loadPopular } from './lib/popular.mjs';
import { readCourses, readNotes } from './lib/courses-text.mjs';
import { courseNotes, notesByPosition, openingNotes } from './lib/notes.mjs';

const [popFile, shardArg = '0/1', only] = process.argv.slice(2), [shard, shards] = shardArg.split('/').map(Number);
const engine = createEngine(`${process.env.CACHE ?? '/tmp'}/notes-${shard}.jsonl`), popular = loadPopular(popFile), byPos = notesByPosition(readNotes());
const courses = new Map(readCourses().courses.map((c) => [c.id, c]));
const size = (f) => Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')).lines).length;
// Big files first, dealt out so that the shards finish together. Lines are counted, not bytes, so a second run deals them the same way and finds its cache.
const files = ['courses', 'openings'].flatMap((d) => fs.readdirSync(`generated/${d}`).map((f) => ({ d, id: f.slice(0, -5), file: `generated/${d}/${f}`, w: size(`generated/${d}/${f}`) * (d === 'courses' ? 2.5 : 1) })));
const load = Array(shards).fill(0);
for (const f of files.filter((x) => !only || only.split(',').includes(x.id)).sort((a, b) => b.w - a.w)) {
  const s = load.indexOf(Math.min(...load)); load[s] += f.w;
  if (s !== shard) continue;
  const g = JSON.parse(fs.readFileSync(f.file, 'utf8'));
  let out;
  if (f.d === 'courses') {
    const course = courses.get(f.id), me = course.side === 'white' ? 0 : 1, chosen = new Map(), written = new Map();
    const lines = g.lines.map((l) => ({ ...l, moves: l.moves.split(' ') }));
    for (const l of lines) { const c = new Chess(); l.moves.forEach((m, i) => { if (i % 2 === me) { const k = posKey(c.fen()); chosen.set(k, (chosen.get(k) ?? new Set()).add(m)); } c.move(m); }); }
    for (const l of course.lines) l.moves.forEach((_, i) => { const k = l.moves.slice(0, i + 1).join(' '); if (l.notes[i] && !written.has(k)) written.set(k, l.notes[i]); });
    const { texts, notes } = await courseNotes(course, lines, { engine, popular, written, byPos, chosen, start: course.first.split(' ').filter((t) => !/^\d+\.+$/.test(t)).length });
    out = { ...g, lines: g.lines.map((l, i) => ({ ...l, n: notes[i] })), texts };
  } else {
    const shared = { texts: [], index: new Map() }, lines = {};
    for (const [k, l] of Object.entries(g.lines)) lines[k] = { ...l, n: await openingNotes(l.moves.split(' '), shared, { engine, popular, byPos }) };
    out = { ...g, lines, texts: shared.texts };
  }
  fs.writeFileSync(f.file, JSON.stringify(out));
  console.log(f.id, out.texts.length, engine.searches);
}
console.log('finished');
engine.close();
