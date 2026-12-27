import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { hash, parseLine, parsePgn, posKey } from '../src/chesslib.mjs';
import { idea } from '../scripts/lib/ideas.mjs';
import { canonical, emptyState, mergeStates } from '../src/merge.mjs';

test('parseLine reads notes and puzzle marks', () => {
  const l = parseLine('1. e4 {Centre.} e5 2. Nf3 d6? {Slip.} 3. d4');
  assert.deepEqual(l.moves, ['e4', 'e5', 'Nf3', 'd6', 'd4']);
  assert.deepEqual(l.notes, { 0: 'Centre.', 3: 'Slip.' });
  assert.equal(l.puzzleFrom, 4);
  assert.throws(() => parseLine('1. e4 e5 2. Ke3'), /Illegal move "Ke3"/);
});

test('posKey ignores move counters', () => {
  const a = new Chess(), b = new Chess();
  for (const m of ['Nf3', 'Nf6', 'Nc3', 'Nc6']) a.move(m);
  for (const m of ['Nc3', 'Nc6', 'Nf3', 'Nf6']) b.move(m);
  assert.equal(posKey(a.fen()), posKey(b.fen()));
});

test('parsePgn turns nested variations into lines', () => {
  const r = parsePgn('[Event "Study: One"]\n\n1. e4 e5 (1... c5 {Sicilian.} 2. Nf3 (2. c3 d5) 2... d6) 2. Nf3 $1 Nc6 *\n\n[Event "Two"]\n\n1. d4 d5 1-0');
  assert.deepEqual(r.map((l) => l.moves.join(' ')).sort(), ['d4 d5', 'e4 c5 Nf3 d6', 'e4 c5 c3 d5', 'e4 e5 Nf3 Nc6']);
  assert.equal(r.find((l) => l.moves[2] === 'c3').notes[1], 'Sicilian.');
  assert.throws(() => parsePgn('1. e4 e5 2. Qh6'), /not a legal move/);
  assert.throws(() => parsePgn('1. e4 (1. d4'), /not closed/);
});

test('parsePgn drops prefixes and exact duplicates', () => {
  assert.equal(parsePgn('[Event "a"]\n\n1. e4 e5\n\n[Event "b"]\n\n1. e4 e5 2. Nf3\n\n[Event "c"]\n\n1. e4 e5 2. Nf3').length, 1);
});

test('merging two devices keeps the newest work and is order independent', () => {
  const a = { ...emptyState(), cards: { x: { last: 5 }, y: { last: 1 } }, days: { d: 2 }, customs: { c: { t: 9, value: null } }, fields: { theme: { t: 1, value: 'dark' } } };
  const b = { ...emptyState(), cards: { x: { last: 3 }, z: { last: 2 } }, days: { d: 4 }, customs: { c: { t: 5, value: { id: 'c' } } }, fields: { theme: { t: 2, value: 'light' } } };
  const m = mergeStates(a, b);
  assert.equal(canonical(m), canonical(mergeStates(b, a)));
  assert.equal(canonical(m), canonical(mergeStates(m, b)));
  assert.equal(m.cards.x.last, 5);
  assert.deepEqual(Object.keys(m.cards).sort(), ['x', 'y', 'z']);
  assert.equal(m.days.d, 4);
  assert.equal(m.customs.c.value, null, 'a newer deletion wins');
  assert.equal(m.fields.theme.value, 'light');
});

const read = (f) => JSON.parse(fs.readFileSync(`public/data/${f}.json`));

test('every course is a deep repertoire with an idea for every move', () => {
  for (const c of read('courses')) {
    const { texts, lines: notes } = read(`notes/${c.id}`), ids = new Set(c.lines.map((l) => l.id));
    assert.ok(c.blurb && c.ideas.length >= 3 && c.lines.length >= 15, `${c.id} has only ${c.lines.length} lines`);
    assert.equal(ids.size, c.lines.length, `${c.id} repeats a line id`);
    const first = c.first.split(' ').filter((t) => !/^\d/.test(t));
    let plies = 0;
    for (const l of c.lines) {
      const chess = new Chess(), moves = l.moves.split(' ');
      moves.forEach((m) => chess.move(m));
      plies += moves.length;
      assert.equal(notes[l.id].length, moves.length, `${l.id} needs a note for every move`);
      assert.ok(notes[l.id].every((t) => texts[t]?.length > 15), `${l.id} has an empty note`);
      if (l.p !== undefined) assert.equal(l.p % 2 === 0 ? 'white' : 'black', c.side, `${l.id} puzzle side`);
      if (l.parent) assert.ok(ids.has(l.parent), `${l.id} branches off a line that is not there`);
    }
    assert.ok(plies / c.lines.length >= 25, `${c.id} averages ${(plies / c.lines.length / 2).toFixed(1)} moves`);
    assert.ok(c.lines.some((l) => first.every((m, i) => l.moves.split(' ')[i] === m)), `${c.id} never reaches its own first moves`);
  }
});

test('a course gives one answer to each position it teaches, except where the written lines offer a choice', () => {
  for (const c of read('courses')) {
    const written = new Set(c.lines.filter((l) => !l.parent).map((l) => l.id)), seen = new Map();
    for (const l of c.lines) {
      const chess = new Chess();
      l.moves.split(' ').forEach((m, i) => {
        const k = posKey(chess.fen());
        if ((i % 2 === 0) === (c.side === 'white')) { if (!seen.has(k)) seen.set(k, new Set()); if (written.has(l.id)) seen.get(k).add(m); else if (seen.get(k).size) assert.ok(seen.get(k).has(m), `${l.id} plays ${m}, elsewhere ${[...seen.get(k)]}`); else seen.get(k).add(m); }
        chess.move(m);
      });
    }
  }
});

test('every named opening is played on with an idea for every move', () => {
  const o = read('openings');
  let plies = 0;
  for (const f of o.families) {
    const { texts, lines } = read(`openings/${f.id}`);
    for (const i of f.lines) {
      const [, name, m, more] = o.lines[i], moves = `${m} ${more}`.trim().split(' '), chess = new Chess();
      moves.forEach((x) => chess.move(x));
      plies += moves.length;
      const n = lines[hash(m)];
      assert.equal(n?.length, moves.length, `${name} needs a note for every move`);
      assert.ok(n.every((t) => texts[t]?.length > 15), name);
    }
  }
  assert.ok(plies / o.lines.length >= 22, `named openings average ${(plies / o.lines.length / 2).toFixed(1)} moves`);
});

test('ideas explain captures, threats and mistakes', () => {
  const at = (...m) => { const c = new Chess(); m.forEach((x) => c.move(x)); return c.fen(); };
  assert.match(idea(at('e4', 'e5'), 'Nf3', { you: 'w' }), /Develops the knight and attacks the pawn on e5/);
  assert.match(idea(at('e4', 'd5', 'exd5'), 'Qxd5', { you: 'w', prev: { captured: 'p', to: 'd5' } }), /(Recaptures|Takes back) on d5/);
  assert.match(idea(at('e4', 'e5', 'Nf3'), 'f6', { you: 'w', loss: 160, after: { cp: 160, pv: ['f3e5'] }, punish: ['f3e5'] }), /mistake, worth about 1\.6 pawns: Nxe5 is strong/);
  assert.equal(idea(at('f3', 'e5', 'g4'), 'Qh4#', {}), 'Checkmate. The king has no square left and nothing can block or capture.');
});
