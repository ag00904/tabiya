import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { epd, hash, parseLine, parsePgn, posKey } from '../src/chesslib.mjs';
import { idea, whyBetter } from '../src/ideas.mjs';
import { commentary } from '../src/commentary.mjs';
import { whyBad } from '../src/tactics.mjs';
import { accuracies, rateGame, sacrifice, winPct } from '../src/rate.mjs';
import { century, opera } from './games.mjs';
import { LENGTH, render, soundBetween, soundOf } from '../src/sounds.mjs';
import { buildTree, knownMoves, movesAt, pickReply, useOf } from '../src/tree.mjs';
import { coursePgn, fallible, gamePgn, humanReply, materialLead } from '../src/play.mjs';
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
  const a = { ...emptyState(), cards: { x: { last: 5 }, y: { last: 1 } }, days: { d: 2 }, spots: { p: { t: 4, ok: 2 } }, customs: { c: { t: 9, value: null } }, fields: { theme: { t: 1, value: 'dark' } } };
  const b = { ...emptyState(), cards: { x: { last: 3 }, z: { last: 2 } }, days: { d: 4 }, spots: { p: { t: 3, ok: 0 } }, customs: { c: { t: 5, value: { id: 'c' } } }, fields: { theme: { t: 2, value: 'light' } } };
  const m = mergeStates(a, b);
  assert.equal(canonical(m), canonical(mergeStates(b, a)));
  assert.equal(canonical(m), canonical(mergeStates(m, b)));
  assert.equal(m.cards.x.last, 5);
  assert.deepEqual(Object.keys(m.cards).sort(), ['x', 'y', 'z']);
  assert.equal(m.days.d, 4);
  assert.equal(m.spots.p.ok, 2);
  assert.equal(m.customs.c.value, null, 'a newer deletion wins');
  assert.equal(m.fields.theme.value, 'light');
});

const read = (f) => JSON.parse(fs.readFileSync(`public/data/${f}.json`));

test('every course ends its lines where the opening is over, with an idea for every move and a plan at the end', () => {
  for (const c of read('courses')) {
    const { texts, lines: notes, ends } = read(`notes/${c.id}`), ids = new Set(c.lines.map((l) => l.id));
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
      assert.ok(ends[l.id]?.length > 20, `${l.id} ends without a plan`);
      assert.ok(l.w >= 0 && l.w <= 1, `${l.id} has no share of games`);
      assert.ok(chess.isGameOver() || (moves.length >= 9 && moves.length <= 32), `${l.id} is ${moves.length} plies long`);
      if (l.p !== undefined) assert.equal(l.p % 2 === 0 ? 'white' : 'black', c.side, `${l.id} puzzle side`);
      if (l.parent) assert.ok(ids.has(l.parent), `${l.id} branches off a line that is not there`);
    }
    assert.ok(plies / c.lines.length >= 15 && plies / c.lines.length <= 26, `${c.id} averages ${(plies / c.lines.length / 2).toFixed(1)} moves`);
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

test('a practice opponent plays what people play, then makes mistakes that fit its level', () => {
  assert.equal(humanReply(undefined), null); assert.equal(humanReply({ e4: 7 }), null);
  assert.deepEqual(humanReply({ e5: 30, c5: 10 }, () => 0.8), { san: 'c5', share: 0.25 });
  const lines = [{ cp: -80, pv: ['a7a6'] }, { cp: -60, pv: ['b7b6'] }, { cp: 400, pv: ['g7g5'] }], tally = (level) => { let bad = 0; for (let i = 0; i < 1000; i++) bad += fallible(lines, -1, level, () => (i + 0.5) / 1000) === 'g7g5'; return bad; };
  assert.ok(tally('easy') > tally('medium')); assert.equal(tally('hard'), 0); assert.equal(fallible([], 1, 'easy'), null);
  assert.equal(new Chess().loadPgn(gamePgn(['e4', 'e5', 'Nf3'], { white: 'You', black: 'X', result: '*', date: '2027-01-02', event: 'A "b"' })), undefined);
  assert.equal(materialLead(new Chess().fen()), 0); assert.equal(materialLead('4k3/8/8/8/8/8/P7/R3K3 w - - 0 1'), 6); assert.equal(materialLead('q3k3/8/8/8/8/8/P7/4K3 w - - 0 1'), -8);
  const popular = read('popular'), start = popular[posKey(new Chess().fen())]; assert.ok(start.e4 > 1000);
});

test('a course saved as PGN can be read back with its notes', () => {
  const c = read('courses').find((x) => x.id === 'petrov'), { texts, lines: notes, ends } = read('notes/petrov');
  const lines = c.lines.map((l) => ({ ...l, moves: l.moves.split(' '), notes: Object.fromEntries(notes[l.id].map((t, i) => [i, texts[t]])), end: ends[l.id] }));
  const back = parsePgn(coursePgn({ name: c.name, lines }));
  for (const l of lines) assert.ok(back.some((b) => b.moves.join(' ').startsWith(l.moves.join(' '))), l.name);
  const one = back.find((b) => b.moves.join(' ') === lines[0].moves.join(' ')); assert.equal(one.notes[3], lines[0].notes[3]);
  assert.doesNotThrow(() => new Chess().loadPgn(coursePgn({ name: 'x', lines: lines.slice(0, 1) })));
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
  assert.ok(plies / o.lines.length >= 14 && plies / o.lines.length <= 22, `named openings average ${(plies / o.lines.length / 2).toFixed(1)} moves`);
});

test('ideas explain captures, threats and mistakes', () => {
  const at = (...m) => { const c = new Chess(); m.forEach((x) => c.move(x)); return c.fen(); };
  assert.match(idea(at('e4', 'e5'), 'Nf3', { you: 'w' }), /Develops the knight and attacks the pawn on e5/);
  assert.match(idea(at('e4', 'd5', 'exd5'), 'Qxd5', { you: 'w', prev: { captured: 'p', to: 'd5' } }), /(Recaptures|Takes back) on d5/);
  assert.match(idea(at('e4', 'e5', 'Nf3'), 'f6', { you: 'w', loss: 160, after: { cp: 160, pv: ['f3e5'] }, punish: ['f3e5'] }), /mistake, worth about 1\.6 pawns.*Nxe5/);
  assert.equal(idea(at('f3', 'e5', 'g4'), 'Qh4#', {}), 'Checkmate. The king has no square left and nothing can block or capture.');
});

const at = (pgn, ply) => { const c = new Chess(); c.loadPgn(pgn); const m = c.history({ verbose: true })[ply - 1]; return [m.before, m.san]; };
test('sacrifices are told apart from trades and pieces that were already lost', () => {
  assert.deepEqual(sacrifice(...at(opera, 31)), { square: 'b8', piece: 'q', net: 9 }); // 16. Qb8+
  assert.equal(sacrifice(...at(opera, 25)).square, 'd7'); // 13. Rxd7
  assert.equal(sacrifice(...at(century, 22)).square, 'a4'); // 11... Na4
  assert.equal(sacrifice(...at(century, 34)).piece, 'q'); // 17... Be6
  assert.equal(sacrifice(...at(opera, 9)), null); // 5. Qxf3 recaptures
  assert.equal(sacrifice(...at(century, 58)), null); // 29... Bf8 blocks a check while a rook was hanging anyway
});

test('moves are rated by the winning chances they lose', () => {
  const c = new Chess(), fens = [c.fen()], sans = ['h3', 'e5', 'g4', 'd5'], ucis = ['h2h3', 'e7e5', 'g2g4', 'd7d5'];
  for (const m of sans) { c.move(m); fens.push(c.fen()); }
  const line = (cp, uci) => ({ cp, pv: [uci] });
  const r = rateGame({ fens, sans, ucis, evals: [[line(30, 'e2e4'), line(25, 'd2d4')], [line(-20, 'e7e5'), line(-10, 'd7d5')], [line(-20, 'd2d4'), line(-25, 'e2e4')], [line(-330, 'd7d5'), line(-320, 'h7h5')], [line(-330, 'f1g2')]] });
  assert.deepEqual(r.moves.map((m) => m.cls), ['good', 'best', 'blunder', 'best']);
  assert.equal(r.accuracy.black, 100); assert.ok(r.accuracy.white < 70);
});

test('a finished game is scored by its result', () => {
  const c = new Chess(), fens = [c.fen()], sans = ['f3', 'e5', 'g4', 'Qh4#'], ucis = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
  for (const m of sans) { c.move(m); fens.push(c.fen()); }
  const l = (cp, pv) => [{ cp, pv: [pv] }], evals = [l(30, 'e2e4'), l(-60, 'e7e5'), l(-60, 'b1c3'), l(-9999, 'd8h4'), []];
  const r = rateGame({ fens, sans, ucis, evals });
  assert.equal(r.moves[2].cls, 'blunder'); assert.equal(r.moves[3].cls, 'best'); assert.ok(r.chances[4] < 1);
  assert.equal(rateGame({ fens: fens.slice(0, 4), sans: sans.slice(0, 3), ucis, evals, drawn: true }).chances[3], 50);
});

test('accuracy is 100 for a perfect game and falls with a blunder', () => {
  assert.equal(accuracies(Array(21).fill(50), Array(20).fill(100)).white, 100);
  const acc = Array(20).fill(100); acc[4] = 10;
  const r = accuracies(Array.from({ length: 21 }, (_, i) => (i < 5 ? 50 : 20)), acc);
  assert.ok(r.white < 75); assert.equal(r.black, 100); assert.equal(winPct(0), 50);
});

test('each kind of move has its own sound', () => {
  assert.deepEqual(['e4', 'exd5', 'O-O', 'O-O-O', 'Bb5+', 'Nxf7+', 'O-O-O+', 'a8=Q', 'bxa8=Q+', 'Qxf7#'].map(soundOf), ['move', 'capture', 'castle', 'castle', 'check', 'check', 'check', 'promote', 'check', 'mate']);
});

test('a board finds the sound between two positions', () => {
  const c = new Chess(), fens = [c.fen()], last = [null];
  for (const m of ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qe5+']) { const x = c.move(m); fens.push(c.fen()); last.push([x.from, x.to]); }
  assert.deepEqual(fens.slice(1).map((f, i) => soundBetween(fens[i], f, last[i + 1])), ['move', 'move', 'capture', 'capture', 'move', 'check']);
  assert.equal(soundBetween(fens[4], fens[3], last[3]), 'move', 'a step back is a plain move');
  assert.equal(soundBetween(fens[0], fens[6], last[6]), 'move', 'so is a jump');
  assert.equal(soundBetween(fens[2], fens[2], last[2]), null);
  assert.equal(soundBetween('7k/P7/8/8/8/8/8/K7 w - - 0 1', '1N5k/8/8/8/8/8/8/K7 b - - 0 1', ['a7', 'b8']), 'move');
  assert.equal(soundBetween('8/P6k/8/8/8/8/8/K7 w - - 0 1', 'N7/7k/8/8/8/8/8/K7 b - - 0 1', ['a7', 'a8']), 'promote');
});

test('sounds are audible, never clip and end in silence', () => {
  assert.equal(new Set(Object.values(LENGTH)).size, Object.keys(LENGTH).length);
  for (const kind of Object.keys(LENGTH)) for (const rate of [44100, 48000]) {
    const s = render(kind, rate), peak = s.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    assert.equal(s.length, Math.round(LENGTH[kind] * rate));
    assert.ok(peak > 0.03 && peak < 0.95, `${kind} peaks at ${peak}`);
    assert.ok(Math.abs(s.at(-1)) < 1e-6);
  }
});

test('a bad move is explained by what it loses and how', () => {
  const at = (...m) => { const c = new Chess(); m.forEach((x) => c.move(x)); return c.fen(); };
  assert.match(whyBad(at('e4', 'e5', 'Nf3', 'Nc6'), 'Nxe5', { reply: ['c6e5', 'd2d4', 'e5g6', 'b1c3', 'd7d6'], best: ['f1b5', 'a7a6'] }).text, /^White gives up the knight for only a pawn, because \.\.\.Nxe5 takes back\.$/);
  assert.match(whyBad('r3k3/p7/8/3N4/8/8/8/4K3 b - - 0 1', 'a6', { reply: ['d5c7', 'e8d7', 'c7a8'], best: ['e8d7', 'd5c3'] }).text, /^Nc7\+ forks the (rook on a8 and the king on e8|king on e8 and the rook on a8), and the rook on a8 falls\./);
  // A defender walks away.
  assert.match(whyBad('4k3/8/2n5/4p3/8/5N2/8/4K2B b - - 0 1', 'Nb4', { reply: ['f3e5'], best: ['e8d7'] }).text, /The knight on c6 was protecting the pawn on e5\. Now that it has moved away, Nxe5 wins the pawn\./);
  assert.match(whyBad('6k1/5ppp/8/8/8/8/r4PPP/1R4K1 b - - 0 1', 'Ra7', { reply: ['b1b8'], best: ['g7g6'], mate: 1 }).text, /Rb8#, which is checkmate on the back rank/);
  assert.match(whyBetter(at('e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4', 'dxe5', 'Bxf3'), ['d1f3'], { prev: { to: 'f3', captured: 'n' } }), /^It takes back on f3\.$/);
});

test('the review says what went wrong, what was better and shows both lines', () => {
  const c = new Chess(), fens = [c.fen()], sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Nxe5', 'Nxe5'], ucis = [];
  for (const m of sans) { const x = c.move(m); ucis.push(x.from + x.to); fens.push(c.fen()); }
  const l = (cp, pv) => [{ cp, mate: null, pv: pv.split(' ') }];
  const evals = [l(30, 'e2e4 e7e5'), l(30, 'e7e5 g1f3'), l(30, 'g1f3 b8c6'), l(30, 'b8c6 f1b5'), l(30, 'f1b5 a7a6'), l(-350, 'c6e5 d2d4'), l(-350, 'd2d4 e5g6')];
  const g = { fens, sans, ucis, offset: 0 }, r = rateGame({ ...g, evals }), x = commentary(g, r, evals, 4);
  assert.equal(r.moves[4].cls, 'blunder');
  assert.equal(x.why, 'White gives up the knight for only a pawn, because ...Nxe5 takes back. White was level before this move and is losing after it.');
  assert.match(x.better, /^Bb5 was better\./);
  assert.equal(x.played, '3... Nxe5 4. d4'); assert.equal(x.best, '3. Bb5 a6');
});

test('all lines of a course form one tree, whatever the move order', () => {
  const line = (id, moves, weight) => ({ id, moves: moves.split(' '), weight, notes: {} });
  const a = line('a', 'd4 d5 c4 e6 Nc3', 0.5), b = line('b', 'c4 e6 d4 d5 Nf3', 0.1), c = line('c', 'd4 Nf6', 0.2);
  const t = buildTree([a, b, c]), at = (...m) => { const x = new Chess(); m.forEach((y) => x.move(y)); return x.fen(); };
  assert.deepEqual(movesAt(t, at()).map((m) => m.san), ['d4', 'c4']);
  const both = movesAt(t, at('d4', 'd5', 'c4', 'e6'));
  assert.deepEqual(both.map((m) => m.san), ['Nc3', 'Nf3']);
  assert.equal(useOf(both[1], ['d4', 'd5', 'c4', 'e6']).line, b); // only known by another move order
  assert.equal(useOf(movesAt(t, at('d4'))[1], ['d4']).line, c);
  assert.equal(t.get(epd(at('d4', 'Nf6'))).ends[0], c);
  const replies = movesAt(t, at('d4'));
  assert.equal(pickReply(replies, () => 0, () => 0).san, 'd5');
  assert.equal(pickReply(replies, (m) => (m === 'd5' ? 5 : 0), () => 0.5).san, 'Nf6'); // what was met already comes up less
  // Further lines only add moves after the same start, and a move back into the course is known too.
  const k = knownMoves(t, [line('x', 'd4 d5 Nf3 Nf6'), line('y', 'e4 d5 Bb5')], ['d4', 'd5'], at('d4', 'd5'));
  assert.deepEqual([k.own, k.more, k.back].map((l) => l.map((m) => m.san)), [['c4'], ['Nf3'], []]);
  assert.deepEqual(knownMoves(t, [], ['c4', 'd5'], at('c4', 'd5')).back.map((m) => m.san), ['d4']);
});
