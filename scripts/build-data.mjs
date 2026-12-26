// Builds public/data/{openings,book,courses}.json from the CC0 lichess opening names and content/*.txt.
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { parseLine, posKey, slug } from '../src/chesslib.mjs';

fs.mkdirSync('public/data', { recursive: true });
fs.mkdirSync('public/engine', { recursive: true });
for (const ext of ['js', 'wasm'])
  fs.copyFileSync(`node_modules/stockfish/bin/stockfish-19-lite-single.${ext}`, `public/engine/stockfish.${ext}`);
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
fs.writeFileSync('public/data/openings.json', JSON.stringify({ lines, families }));
fs.writeFileSync('public/data/book.json', JSON.stringify({ names, book: [...book] }));

// ---- written courses
const courses = [];
let errors = 0;
for (const file of ['content/white.txt', 'content/black.txt']) {
  let c, chapter, name, noteAt;
  fs.readFileSync(file, 'utf8').split('\n').forEach((raw, ln) => {
    const l = raw.trim();
    if (!l) return;
    const rest = l.slice(1).trim();
    if (l.startsWith('##')) chapter = l.slice(2).trim();
    else if (l[0] === '#') {
      const [id, title, side, level, style, first] = rest.split('|').map((s) => s.trim());
      c = { id, name: title, side, level, style, first, blurb: '', ideas: [], lines: [], source: 'course' };
      noteAt = {};
      courses.push(c);
    } else if (l[0] === '>') c.blurb = rest;
    else if (l[0] === '-') c.ideas.push(rest);
    else if (l[0] === '=') name = rest;
    else {
      try {
        const p = parseLine(l);
        // A note is written once per position and shared by every line that passes through it.
        p.moves.forEach((_, i) => {
          const k = p.moves.slice(0, i + 1).join(' ');
          if (p.notes[i]) noteAt[k] ??= p.notes[i];
          else if (noteAt[k]) p.notes[i] = noteAt[k];
        });
        c.lines.push({ id: `${c.id}/${slug(name)}`, name, chapter, ...p });
      } catch (e) { errors++; console.error(`${file}:${ln + 1} ${name}: ${e.message}`); }
    }
  });
}
const ids = courses.flatMap((c) => c.lines.map((l) => l.id));
if (new Set(ids).size !== ids.length) { errors++; console.error('Duplicate line ids'); }
fs.writeFileSync('public/data/courses.json', JSON.stringify(courses));
console.log(`${lines.length} named lines, ${families.length} families, ${book.size} book positions, ${courses.length} courses, ${ids.length} course lines`);
if (errors) process.exit(1);
