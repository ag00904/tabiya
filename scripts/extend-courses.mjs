// Grows every written course into a full repertoire: the replies people really play, up to where the opening is over,
// with an explanation for every move. Needs a native Stockfish. Usage: extend-courses.mjs <popular.json> [shard/shards]
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { posKey } from '../src/chesslib.mjs';
import { createEngine } from './lib/engine.mjs';
import { loadPopular } from './lib/popular.mjs';
import { uci } from './lib/ideas.mjs';
import { courseNotes, notesByPosition } from './lib/notes.mjs';
import { readCourses, readNotes } from './lib/courses-text.mjs';
import { ending } from './lib/ends.mjs';

const [popFile, shardArg = '0/1', only] = process.argv.slice(2);
const [shard, shards] = shardArg.split('/').map(Number);
const PICK = 60000, CHECK = 20000, DEEP = 300000;
const MOST = 70; // lines in one course
const RARE = 0.004; // replies that come up in fewer games of the opening than this are left out
const engine = createEngine(`${process.env.CACHE ?? '/tmp'}/engine-${shard}.jsonl`);
const popular = loadPopular(popFile);
const { courses } = readCourses();
const extra = readNotes();
const strip = (s) => s.split(' ').filter((t) => !/^\d+\.+$/.test(t));
const at = (moves) => { const c = new Chess(); let prev = null; for (const m of moves) prev = c.move(m); return { c, prev, fen: c.fen(), key: posKey(c.fen()) }; };

// Names for replies: our own first, then the lichess list of openings.
const named = new Map();
for (const f of 'abcde') for (const row of fs.readFileSync(`data/${f}.tsv`, 'utf8').trim().split('\n').slice(1)) {
  const [, name, pgn] = row.split('\t');
  named.set(at(strip(pgn)).key, name.split(/[:,] ?/).at(-1).trim());
}
const ours = new Map(readNotes('content/names.txt').map((x) => [at(x.moves).key, x.note]));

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

  // Moves the written lines play again and again. Choosing them elsewhere too keeps the setup the same and leaves less to remember.
  const habit = new Map();
  for (const l of course.lines) for (const m of new Set(l.moves.filter((_, i) => i % 2 === me && i >= start - 1))) habit.set(m, (habit.get(m) ?? 0) + 1);

  /** The student's move: the written one, otherwise the most played move the engine also likes. */
  async function studentMove(fen, key) {
    if (chosen.has(key)) return [...chosen.get(key)][0];
    const lines = await engine.evaluate(fen, PICK, 3);
    if (!lines.length) return null;
    const ok = lines.filter((l) => l.cp >= lines[0].cp - (Math.abs(lines[0].cp) > 250 ? 40 : 30)).map((l) => ({ san: uci(new Chess(fen), l.pv[0]).san, cp: l.cp }));
    const pop = popular(key), share = new Map(pop.moves.map((m) => [m.san, pop.n >= 5 ? m.share : 0]));
    const worth = (x) => x.cp / 30 + (share.get(x.san) ?? 0) * 1.5 + Math.min(2, (habit.get(x.san) ?? 0) / 2);
    ok.sort((a, b) => worth(b) - worth(a));
    let san = ok[0].san;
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
  const material = (c) => { let n = 0; for (const r of c.board()) for (const q of r) if (q) n += (q.color === course.side[0] ? 1 : -1) * { p: 100, n: 300, b: 310, r: 500, q: 900, k: 0 }[q.type]; return n; };
  const home = me ? '8' : '1';
  /** King safe and at least three minor pieces off the back rank. */
  const ready = (c, line) => {
    const king = line.some((m, i) => i % 2 === me && /^(O-O|K)/.test(m)) || !c.board().flat().some((q) => q?.type === 'q' && q.color !== course.side[0]);
    const asleep = ['b', 'c', 'f', 'g'].filter((f) => { const q = c.get(f + home); return q && q.color === course.side[0] && (q.type === 'n' || q.type === 'b'); }).length;
    return king && asleep <= 1;
  };
  /**
   * Plays a line to the point where the opening is over, and no further: people no longer follow a common path,
   * nothing is hanging, and the student is developed or has cashed in on a mistake.
   */
  async function playOut(moves, prob, from, common = prob) {
    let line = [...moves], p = prob;
    for (;;) {
      const { c, fen, key } = at(line);
      if (c.isGameOver()) break;
      if (line.length % 2 === me) {
        const s = await studentMove(fen, key);
        if (!s) break;
        line.push(s);
        continue;
      }
      const pop = popular(key), book = pop.n >= 25 && p >= RARE;
      if (line.length >= Math.max(moves.length, common >= 0.02 ? 16 : 12, from + 3) && !c.inCheck()) {
        const e = (await engine.evaluate(fen, CHECK, 1))[0], reply = uci(new Chess(fen), e.pv[0]), mine = -e.cp, up = material(c);
        const quiet = !reply.captured && !reply.san.includes('+'), won = mine >= 250 && up >= 200, owed = mine - up > 200;
        if (quiet && won && line.length >= from + 5) break;
        // A rare reply gets a short answer; the lines people really meet are played until the pieces are out.
        if (quiet && !book && !owed && (ready(c, line) || line.length >= from + (common < 0.012 ? 7 : 13))) break;
        if (quiet && line.length >= Math.max(from + (common < 0.03 ? 9 : 15), moves.length)) break;
        if (line.length >= Math.max(from + 19, moves.length + 7, 24) || line.length >= 30) break;
      } else if (line.length >= 30) break;
      if (line.length >= start) offer(line, p, key);
      const best = pop.n >= 12 ? pop.moves[0] : null, w = [...(opp.get(key) ?? [])][0];
      if (best && line.length >= start) p *= best.share;
      let san = best?.san ?? w;
      if (!san) { const e = (await engine.evaluate(fen, CHECK, 1))[0]; san = e && uci(new Chess(fen), e.pv[0]).san; }
      if (!san) break;
      line.push(san);
    }
    // A line that runs in circles stops where the circle starts.
    const c = new Chess(), seen = new Set([posKey(c.fen())]);
    for (let i = 0; i < line.length; i++) {
      c.move(line[i]);
      const k = posKey(c.fen());
      if (seen.has(k)) return line.slice(0, i % 2 !== me ? i : i - 1);
      seen.add(k);
    }
    return line;
  }
  const reach = (moves) => { const c = new Chess(); let p = 1; moves.forEach((m, i) => { const k = posKey(c.fen()); if (i >= start && i % 2 !== me) { const q = popular(k); p *= q.moves.find((x) => x.san === m)?.share ?? 0.02; offer(moves.slice(0, i), p / Math.max(0.02, q.moves.find((x) => x.san === m)?.share ?? 0.02), k); } c.move(m); }); return p; };

  const done = [];
  const shared = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  for (const l of course.lines) {
    const p = reach(l.moves), split = Math.max(start, ...course.lines.slice(0, course.lines.indexOf(l)).map((o) => shared(o.moves, l.moves))), prob = reach(l.moves.slice(0, split + 1));
    // How often this very line comes up, counted to where it parts from every other written line.
    const own = reach(l.moves.slice(0, 1 + Math.max(start, ...course.lines.filter((o) => o !== l).map((o) => shared(o.moves, l.moves)))));
    done.push({ ...l, base: l.moves.length, prob, own, moves: await playOut(l.moves, p, split, prob) });
  }
  const taught = new Set();
  const teaches = (moves) => { const c = new Chess(), ks = []; moves.forEach((m, i) => { if (i % 2 === me && i >= start) ks.push(posKey(c.fen())); c.move(m); }); return ks; };
  for (const d of done) teaches(d.moves).forEach((k) => taught.add(k));
  const covered = (m) => { const s = m.join(' ') + ' '; return done.some((d) => (d.moves.join(' ') + ' ').startsWith(s)); };
  while (done.length < MOST && cands.length) {
    cands.sort((a, b) => b.prob - a.prob);
    const n = cands.shift(), s = n.moves.join(' ');
    if (tried.has(s) || covered(n.moves)) continue;
    tried.add(s);
    if (n.prob < RARE) break;
    // Skip replies that only swap the order of moves into a line that is already there.
    const k = at(n.moves).key;
    if (done.some((d) => at(d.moves.slice(0, n.moves.length)).key === k)) continue;
    const moves = await playOut(n.moves, n.prob, n.moves.length), fresh = teaches(moves).filter((x) => !taught.has(x));
    // Worth a lesson only if it teaches something: new positions, and not just the answers already given to another reply.
    if (fresh.length < 2) continue;
    const mine = (m) => m.slice(n.moves.length).filter((_, i) => (i + n.moves.length) % 2 === me).slice(0, 3).join(' ');
    const before = n.moves.slice(0, -1).join(' ');
    if (n.prob < 0.03 && done.some((d) => d.moves.slice(0, n.moves.length - 1).join(' ') === before && mine(d.moves) === mine(moves))) continue;
    fresh.forEach((x) => taught.add(x));
    done.push({ from: n.moves, prob: n.prob, moves });
  }

  // ---- names: the written line it branches from, then where it leaves it
  const num = (moves, i) => `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${moves[i]}`;
  const lcp = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  const base = done.filter((d) => d.base);
  const lines = [];
  const used = new Set();
  for (const d of done) {
    if (d.base) { lines.push(d); used.add(d.name); continue; }
    // A different first reply is an opening of its own, not a branch of somebody else's line.
    const own1 = d.from.length <= start + 2 && !base.some((b) => lcp(b.moves, d.from) >= d.from.length);
    const parent = base.map((b) => ({ b, n: lcp(b.moves, d.from) })).sort((x, y) => y.n - x.n)[0];
    const turns = [];
    for (let i = Math.max(parent.n, start); i < d.from.length; i++) if (i % 2 !== me && (i === parent.n || i === d.from.length - 1)) turns.push(num(d.from, i));
    if (!turns.length) turns.push(num(d.from, d.from.length - 1));
    const here = at(d.from), before = named.get(at(d.from.slice(0, -2)).key), eco = named.get(here.key);
    const own = ours.get(here.key) ?? (eco && eco !== before && ![...used].some((u) => u.startsWith(eco)) && !/Defen[sc]e$|^(Main Line|Open|Closed|Classical|Modern|Normal|Accepted|Declined) ?(Variation)?$/.test(eco) ? eco : null);
    let name = own ? `${own} (${num(d.from, d.from.length - 1)})` : turns.join(', then ');
    if (used.has(name)) name = `${num(d.from, d.from.length - 1)} after ${num(d.from, d.from.length - 2)}`;
    if (used.has(name)) name = `${turns.join(', then ')} (${parent.b.name})`;
    if (used.has(name)) name = `${name} ${lines.length}`;
    used.add(name);
    lines.push({ ...d, id: `${course.id}/${posKey(at(d.from).fen)}${d.from.length}`, name, chapter: own1 ? 'Other replies' : parent.b.chapter, parent: own1 ? undefined : parent.b.id });
    if (own1) base.push(lines.at(-1));
  }

  // Each written line is followed by the lines that branch off it, most common first.
  const ordered = base.flatMap((b) => [b, ...lines.filter((l) => l.parent === b.id).sort((x, y) => y.prob - x.prob)]);
  const { texts, notes, cost } = await courseNotes(course, ordered, { engine, popular, written, byPos, chosen, start, pick: PICK, check: CHECK });
  const out = [];
  for (const [nth, l] of ordered.entries()) {
    const n = notes[nth];
    // A reply that throws the game away makes a good puzzle.
    if (l.from && l.moves.length > l.from.length + 3 && cost.get(`${at(l.from.slice(0, -1)).key} ${l.from.at(-1)}`) >= 170) l.puzzleFrom = l.from.length;
    const last = at(l.moves), e = last.c.isGameOver() ? { cp: 0, pv: [] } : (await engine.evaluate(last.fen, PICK, 3))[0];
    const end = ending(last.c, course.side[0], e, l.plan);
    out.push({ id: l.id, name: l.name, chapter: l.chapter, parent: l.parent, moves: l.moves.join(' '), p: l.puzzleFrom ?? undefined, f: l.from?.length, w: +(l.own ?? l.prob).toFixed(4), r: l.own < l.prob ? +l.prob.toFixed(4) : undefined, end, n });
  }
  fs.writeFileSync(`generated/courses/${course.id}.json`, JSON.stringify({ lines: out, texts }));
  const L = out.map((l) => l.moves.split(' ').length / 2);
  console.log(`${course.id}: ${out.length} lines, average ${(L.reduce((a, b) => a + b) / L.length).toFixed(1)} moves, ${texts.length} notes, ${engine.searches} searches`);
}
fs.mkdirSync('generated/courses', { recursive: true });
const todo = courses.filter((c, i) => (only ? only.split(',').includes(c.id) : i % shards === shard));
for (const c of todo) await grow(c);
engine.close();
