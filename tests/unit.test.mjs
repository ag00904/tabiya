import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { parseLine, parsePgn, posKey } from '../src/chesslib.mjs';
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

test('every course is complete and trains the right side', () => {
  const courses = JSON.parse(fs.readFileSync('public/data/courses.json'));
  for (const c of courses) {
    assert.ok(c.blurb && c.ideas.length >= 3 && c.lines.length >= 4, c.id);
    const first = c.first.split(' ').filter((t) => !/^\d/.test(t));
    for (const l of c.lines) {
      assert.ok(l.moves.filter((_, i) => (i % 2 === 0) === (c.side === 'white')).length >= 3, `${l.id} is too short`);
      assert.ok(Object.keys(l.notes).length >= 3, `${l.id} needs notes`);
      if (l.puzzleFrom !== null) assert.equal(l.puzzleFrom % 2 === 0 ? 'white' : 'black', c.side, `${l.id} puzzle side`);
    }
    assert.ok(c.lines.some((l) => first.every((m, i) => l.moves[i] === m)), `${c.id} never reaches its own first moves`);
  }
});
