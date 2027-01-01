// Grows every written course into a full repertoire: the replies people really play, about 13 moves deep,
// with an explanation for every move. Needs a native Stockfish. Usage: extend-courses.mjs <popular.json> [shard/shards]
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { posKey } from '../src/chesslib.mjs';
import { createEngine } from './lib/engine.mjs';
import { loadPopular } from './lib/popular.mjs';
import { uci } from './lib/ideas.mjs';
import { courseNotes, notesByPosition } from './lib/notes.mjs';
import { readCourses, readNotes } from './lib/courses-text.mjs';

const [popFile, shardArg = '0/1', only] = process.argv.slice(2);
const [shard, shards] = shardArg.split('/').map(Number);
const PICK = 60000, CHECK = 20000, DEEP = 300000, DEPTH = 27;
const TARGET = { italian: 110, 'ruy-lopez': 110, 'open-games-black': 110, 'caro-kann': 80, french: 80, najdorf: 80, london: 80, vienna: 70, 'queens-gambit': 80, 'kings-indian': 75, scandinavian: 60, alapin: 60 };
const engine = createEngine(`${process.env.CACHE ?? '/tmp'}/engine-${shard}.jsonl`);
const popular = loadPopular(popFile);
const { courses } = readCourses();
const extra = readNotes();
const strip = (s) => s.split(' ').filter((t) => !/^\d+\.+$/.test(t));
const at = (moves) => { const c = new Chess(); let prev = null; for (const m of moves) prev = c.move(m); return { c, prev, fen: c.fen(), key: posKey(c.fen()) }; };

async function grow(course) {
  const me = course.side === 'white' ? 0 : 1, start = strip(course.first).length;
  const chosen = new Map(); // position -> student moves the course plays
  const written = new Map(); // move path -> note
  const opp = new Map(); // position -> written opponent replies
  const note = (path, n) => { if (!written.has(path)) written.set(path, n); };
  for (const l of course.lines) {
    const c = new Chess();
    l.moves.forEach((m, i) => {
      const k = posKey(c.fen()), map = i % 2 === me ? chosen : opp;
      map.set(k, (map.get(k) ?? new Set()).add(m));
      c.move(m);
      if (l.notes[i]) note(l.moves.slice(0, i + 1).join(' '), l.notes[i]);
    });
  }
  for (const { moves } of readNotes('content/choices.txt')) {
    const { key } = at(moves.slice(0, -1));
    if (moves.length % 2 === (me ? 0 : 1) && !chosen.has(key)) chosen.set(key, new Set([moves.at(-1)]));
  }
  const byPos = notesByPosition(extra);

  /** The student's move: the written one, otherwise the most played move the engine also likes. */
  async function studentMove(fen, key) {
    if (chosen.has(key)) return [...chosen.get(key)][0];
    const lines = await engine.evaluate(fen, PICK, 3);
    if (!lines.length) return null;
    const ok = lines.filter((l) => l.cp >= lines[0].cp - (Math.abs(lines[0].cp) > 250 ? 40 : 22)).map((l) => ({ san: uci(new Chess(fen), l.pv[0]).san }));
    const pop = new Map(popular(key).moves.map((m) => [m.san, m.n]));
    ok.sort((a, b) => (pop.get(b.san) ?? 0) - (pop.get(a.san) ?? 0));
    let san = (pop.get(ok[0].san) ?? 0) >= 5 ? ok[0].san : uci(new Chess(fen), lines[0].pv[0]).san;
    // If a quick look at the result raises any doubt, a deep search has to agree before the move is taught.
    const c = new Chess(fen); c.move(san);
    const drop = async (before, nodes) => (c.isCheckmate() ? 0 : before.cp + (c.isGameOver() ? 0 : (await engine.evaluate(c.fen(), nodes, 1))[0].cp));
    if ((await drop(lines[0], CHECK)) >= 9) {
      const deep = (await engine.evaluate(fen, DEEP, 1))[0], best = uci(new Chess(fen), deep.pv[0]).san;
      if (best !== san) { const d = await drop(deep, DEEP); if (d >= (deep.cp - d > 200 ? 120 : 40)) san = best; }
    }
    chosen.set(key, new Set([san]));
    return san;
  }
  const cands = [], tried = new Set();
  const offer = (moves, prob, key) => {
    const p = popular(key);
    const w = [...(opp.get(key) ?? [])];
    for (const m of p.moves) if (p.n >= 8 && m.n >= 3 && m.share >= 0.04) cands.push({ moves: [...moves, m.san], prob: prob * m.share, w: w.includes(m.san) });
  };
  /** Plays a line out to full length, noting other replies along the way. */
  async function playOut(moves, prob) {
    let line = [...moves], p = prob, bonus = 0;
    for (;;) {
      const { c, fen, key } = at(line);
      if (c.isGameOver()) break;
      const mine = line.length % 2 === me;
      if (!mine && line.length >= DEPTH - 1) break;
      if (mine) {
        const s = await studentMove(fen, key);
        if (!s) break;
        line.push(s);
        const e = (await engine.evaluate(fen, PICK, 3))[0];
        // Once the win is clear, three more good moves are enough.
        if (e.cp > 450 && ++bonus > 3 && line.length > moves.length + 5) break;
      } else {
        if (line.length >= start) offer(line, p, key);
        const pop = popular(key);
        const best = pop.n >= 12 ? pop.moves[0] : null;
        const w = [...(opp.get(key) ?? [])][0];
        if (best && line.length >= start) p *= best.share;
        let san = best?.san ?? w;
        if (!san) { const e = (await engine.evaluate(fen, CHECK, 1))[0]; san = e && uci(new Chess(fen), e.pv[0]).san; }
        if (!san) break;
        line.push(san);
      }
    }
    return line;
  }
  const reach = (moves) => { const c = new Chess(); let p = 1; moves.forEach((m, i) => { const k = posKey(c.fen()); if (i >= start && i % 2 !== me) { const q = popular(k); p *= q.moves.find((x) => x.san === m)?.share ?? 0.02; offer(moves.slice(0, i), p / Math.max(0.02, q.moves.find((x) => x.san === m)?.share ?? 0.02), k); } c.move(m); }); return p; };

  const done = [];
  for (const l of course.lines) { const p = reach(l.moves); done.push({ ...l, base: l.moves.length, moves: await playOut(l.moves, p) }); }
  const covered = (m) => { const s = m.join(' ') + ' '; return done.some((d) => (d.moves.join(' ') + ' ').startsWith(s)); };
  const target = Math.max(TARGET[course.id] ?? 50, done.length + 25);
  while (done.length < target && cands.length) {
    cands.sort((a, b) => b.prob - a.prob);
    const n = cands.shift(), s = n.moves.join(' ');
    if (tried.has(s) || covered(n.moves)) continue;
    tried.add(s);
    if (n.prob < 0.0015) break;
    // Skip replies that only swap the order of moves into a line that is already there.
    const k = at(n.moves).key;
    if (done.some((d) => at(d.moves.slice(0, n.moves.length)).key === k)) continue;
    done.push({ from: n.moves, prob: n.prob, moves: await playOut(n.moves, n.prob) });
  }

  // ---- names: the written line it branches from, then where it leaves it
  const num = (moves, i) => `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${moves[i]}`;
  const lcp = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  const base = done.filter((d) => d.base);
  const lines = [];
  const used = new Set();
  for (const d of done) {
    if (d.base) { lines.push(d); used.add(d.name); continue; }
    const parent = base.map((b) => ({ b, n: lcp(b.moves, d.from) })).sort((x, y) => y.n - x.n)[0];
    const turns = [];
    for (let i = parent.n; i < d.from.length; i++) if (i % 2 !== me && (i === parent.n || i === d.from.length - 1)) turns.push(num(d.from, i));
    if (!turns.length) turns.push(num(d.from, d.from.length - 1));
    let name = turns.join(', ');
    if (used.has(name)) name = `${name} (after ${num(d.from, d.from.length - 2)})`;
    if (used.has(name)) name = `${name} ${lines.length}`;
    used.add(name);
    lines.push({ ...d, id: `${course.id}/${posKey(at(d.from).fen)}${d.from.length}`, name, chapter: parent.b.chapter, parent: parent.b.id });
  }

  // Each written line is followed by the lines that branch off it, most common first.
  const ordered = base.flatMap((b) => [b, ...lines.filter((l) => l.parent === b.id).sort((x, y) => y.prob - x.prob)]);
  const { texts, notes, cost } = await courseNotes(course, ordered, { engine, popular, written, byPos, chosen, start, pick: PICK, check: CHECK });
  const out = [];
  for (const [nth, l] of ordered.entries()) {
    const n = notes[nth];
    // A reply that throws the game away makes a good puzzle.
    if (l.from && l.moves.length > l.from.length + 3 && cost.get(`${at(l.from.slice(0, -1)).key} ${l.from.at(-1)}`) >= 170) l.puzzleFrom = l.from.length;
    out.push({ id: l.id, name: l.name, chapter: l.chapter, parent: l.parent, moves: l.moves.join(' '), p: l.puzzleFrom ?? undefined, f: l.from?.length, n });
  }
  fs.writeFileSync(`generated/courses/${course.id}.json`, JSON.stringify({ lines: out, texts }));
  const L = out.map((l) => l.moves.split(' ').length / 2);
  console.log(`${course.id}: ${out.length} lines, average ${(L.reduce((a, b) => a + b) / L.length).toFixed(1)} moves, ${texts.length} notes, ${engine.searches} searches`);
}
fs.mkdirSync('generated/courses', { recursive: true });
const todo = courses.filter((c, i) => (only ? only.split(',').includes(c.id) : i % shards === shard));
for (const c of todo) await grow(c);
engine.close();
