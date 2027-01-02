// Builds public/data from the CC0 lichess opening names, content/*.txt and generated/ (see README).
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { hash, posKey, slug } from '../src/chesslib.mjs';
import { readCourses, readNotes } from './lib/courses-text.mjs';

fs.mkdirSync('public/data', { recursive: true });
fs.mkdirSync('public/engine', { recursive: true });
// The small engine starts at once and is used everywhere; the full one is downloaded only for single game reviews.
for (const ext of ['js', 'wasm']) {
  fs.copyFileSync(`node_modules/stockfish/bin/stockfish-19-lite-single.${ext}`, `public/engine/stockfish.${ext}`);
  fs.copyFileSync(`node_modules/stockfish/bin/stockfish-19-single.${ext}`, `public/engine/stockfish-full.${ext}`);
}
fs.copyFileSync('node_modules/stockfish/Copying.txt', 'public/engine/COPYING.txt');

// ---- named openings
const lines = [], names = {}, book = new Set();
for (const f of 'abcde') {
  for (const row of fs.readFileSync(`data/${f}.tsv`, 'utf8').trim().split('\n').slice(1)) {
    const [eco, name, pgn] = row.split('\t');
    const chess = new Chess(), moves = [];
    book.add(posKey(chess.fen()));
    for (const t of pgn.split(' ').filter((t) => !/^\d+\.$/.test(t))) {
      moves.push(chess.move(t).san);
      book.add(posKey(chess.fen()));
    }
    names[posKey(chess.fen())] = lines.length;
    lines.push([eco, name, moves.join(' ')]);
  }
}
const fams = new Map();
lines.forEach(([eco, name, m], i) => {
  const fam = name.split(':')[0].split(',')[0].trim();
  if (!fams.has(fam)) fams.set(fam, { id: slug(fam), name: fam, lines: [], ecos: new Set() });
  const f = fams.get(fam);
  f.lines.push(i); f.ecos.add(eco);
  // Show the moves of the opening itself when it has its own entry, otherwise its shortest line.
  const len = m.split(' ').length, exact = name === fam;
  if (!f.moves || (exact && !f.exact) || (exact === f.exact && len < f.moves.split(' ').length)) { f.moves = m; f.exact = exact; }
});
const families = [...fams.values()].map((f) => {
  const e = [...f.ecos].sort();
  const n = f.moves.split(' ').length;
  return { id: f.id, name: f.name, lines: f.lines, moves: f.moves, ecos: e.length > 1 ? `${e[0]}–${e.at(-1)}` : e[0], side: n % 2 ? 'white' : 'black' };
}).sort((a, b) => b.lines.length - a.lines.length);
// Longer continuations for the named lines, with their explanations in one file per opening.
fs.rmSync('public/data/openings', { recursive: true, force: true });
fs.mkdirSync('public/data/openings', { recursive: true });
for (const f of families) {
  const g = JSON.parse(fs.readFileSync(`generated/openings/${f.id}.json`, 'utf8')), n = {};
  for (const i of f.lines) { const k = hash(lines[i][2]), l = g.lines[k]; lines[i][3] = l.moves.slice(lines[i][2].length).trim(); n[k] = l.n; }
  fs.writeFileSync(`public/data/openings/${f.id}.json`, JSON.stringify({ texts: g.texts, lines: n }));
}
fs.writeFileSync('public/data/openings.json', JSON.stringify({ lines, families }));
fs.writeFileSync('public/data/book.json', JSON.stringify({ names, book: [...book] }));

// Written ideas by position, so that the game review can explain known theory too.
fs.writeFileSync('public/data/ideas.json', JSON.stringify(Object.fromEntries(readNotes().map(({ moves, note }) => {
  const c = new Chess();
  moves.slice(0, -1).forEach((m) => c.move(m));
  return [`${posKey(c.fen())} ${moves.at(-1)}`, note];
}))));

// Replies people really play, for practice games. Rare positions and one-off moves are left out to keep the download small.
fs.writeFileSync('public/data/popular.json', JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync('data/popular.json', 'utf8')))
  .map(([k, m]) => [k, Object.fromEntries(Object.entries(m).filter(([, n]) => n >= 3))]).filter(([, m]) => Object.values(m).reduce((a, b) => a + b, 0) >= 8))));

// ---- courses: written text plus the generated repertoire around it
fs.rmSync('public/data/notes', { recursive: true, force: true });
fs.mkdirSync('public/data/notes', { recursive: true });
const { courses, errors } = readCourses();
errors.forEach((e) => console.error(e));
let total = 0;
const out = courses.map(({ lines: written, ...c }) => {
  const g = JSON.parse(fs.readFileSync(`generated/courses/${c.id}.json`, 'utf8'));
  for (const w of written) {
    const l = g.lines.find((x) => x.id === w.id);
    if (!l || !`${l.moves} `.startsWith(`${w.moves.join(' ')} `)) { errors.push(w.id); console.error(`${w.id} changed. Run scripts/extend-courses.mjs again.`); }
  }
  if (new Set(g.lines.map((l) => l.id)).size !== g.lines.length) { errors.push(c.id); console.error(`Duplicate line ids in ${c.id}`); }
  fs.writeFileSync(`public/data/notes/${c.id}.json`, JSON.stringify({ texts: g.texts, lines: Object.fromEntries(g.lines.map((l) => [l.id, l.n])), ends: Object.fromEntries(g.lines.map((l) => [l.id, l.end])) }));
  total += g.lines.length;
  return { ...c, source: 'course', lines: g.lines.map(({ n, end, ...l }) => l) };
});
fs.writeFileSync('public/data/courses.json', JSON.stringify(out));
console.log(`${lines.length} named lines, ${families.length} families, ${book.size} book positions, ${out.length} courses, ${total} course lines`);
if (errors.length) process.exit(1);
