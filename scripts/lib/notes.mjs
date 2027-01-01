// Writes the note for every move of a set of lines. Used when lines are made, and on its own by write-notes.mjs.
import { Chess } from 'chess.js';
import { posKey } from '../../src/chesslib.mjs';
import { idea, label, uci } from './ideas.mjs';

const fenAt = (moves) => { const c = new Chess(); let prev = null; for (const m of moves) prev = c.move(m); return { fen: c.fen(), key: posKey(c.fen()), prev }; };

/** What a colour would do if it could move now. That is its threat. */
async function freeMove(engine, fen, colour, nodes) {
  const f = fen.split(' '); f[1] = colour; f[3] = '-';
  const c = new Chess();
  try { c.load(f.join(' ')); } catch { return null; }
  if (c.inCheck() || c.isGameOver()) return null;
  const e = (await engine.evaluate(c.fen(), nodes, 1))[0];
  return e && { cp: e.cp, move: uci(c, e.pv[0]) };
}

/** The other side's free move, if the move just made takes the strength out of it. mine and gain are centipawns for the other side. */
async function stopped(engine, a, t, mine, gain, nodes) {
  if (gain < 40 || t.move.captured) return undefined;
  const c = new Chess(a.fen());
  let x;
  try { x = c.move(t.move.san); } catch { return { san: t.move.san }; }
  if (x.from !== t.move.from || c.isGameOver()) return undefined;
  const r = (await engine.evaluate(c.fen(), nodes, 1))[0];
  return mine + r.cp > 45 ? { san: t.move.san } : undefined;
}

/** A tempting move that goes wrong here, or else the next best move when it is much worse. Both show why the taught move is needed. */
async function instead(engine, fen, san, top, pop, nodes, skip) {
  if (pop.n >= 12) for (const x of pop.moves.slice(0, 5)) {
    if (x.san === san || x.share < 0.08 || skip?.has(x.san)) continue;
    const c = new Chess(fen); c.move(x.san);
    if (c.isGameOver()) continue;
    const r = (await engine.evaluate(c.fen(), nodes, 1))[0], loss = top[0].cp + r.cp;
    if (loss >= 80) return { trap: { san: x.san, share: x.share, loss, line: r.pv } };
  }
  const next = top.find((l) => uci(new Chess(fen), l.pv[0])?.san !== san);
  const first = uci(new Chess(fen), top[0].pv[0])?.san === san;
  if (!first || !next || top[0].cp - next.cp < 80 || top[0].cp > 600) return {};
  return { only: { san: uci(new Chess(fen), next.pv[0]).san, loss: top[0].cp - next.cp, line: next.pv.slice(1) } };
}

/**
 * Notes for a course. lines: [{ moves: [san] }]. written: Map "moves" -> note of the course. byPos: Map "position move" -> shared note.
 * Returns { texts, notes (indexes into texts per line), cost (centipawns lost by "position move") }.
 */
export async function courseNotes(course, lines, { engine, popular, written, byPos, chosen, start, pick = 60000, check = 20000 }) {
  const me = course.side === 'white' ? 0 : 1, texts = [], index = new Map(), cost = new Map(), notes = [];
  async function explain(moves, i) {
    const path = moves.slice(0, i + 1).join(' '), before = fenAt(moves.slice(0, i)), k = `${before.key} ${moves[i]}`;
    if (index.has(k)) return index.get(k);
    const mine = i % 2 === me, a = new Chess(before.fen), m = a.move(moves[i]);
    const top = await engine.evaluate(before.fen, mine ? pick : check, mine ? 3 : 1);
    const after = a.isGameOver() ? null : (await engine.evaluate(a.fen(), mine ? check : pick, mine ? 1 : 3))[0];
    const loss = after ? Math.max(0, top[0].cp + after.cp) : 0;
    cost.set(k, loss);
    const o = { you: course.side[0], prev: before.prev, after, loss, punish: after?.pv, best: top[0].pv };
    if (!a.inCheck() && after) {
      const t = await freeMove(engine, a.fen(), m.color, check);
      if (t?.move && t.cp + after.cp > 160 && (t.move.captured || t.cp > 9000)) o.ownThreat = { to: t.move.to, label: t.cp > 9000 && t.move.san.includes('#') ? `mate with ${label(t.move)}` : label(t.move) };
    }
    if (mine && !new Chess(before.fen).inCheck()) {
      const t = await freeMove(engine, before.fen, m.color === 'w' ? 'b' : 'w', check), gain = t ? t.cp + top[0].cp : 0;
      if (t?.move && gain > 130 && (t.move.captured || t.cp > 9000)) {
        const again = new Chess(a.fen()); let still = false;
        try { const x = again.move(t.move.san); still = !!x && after.cp > -top[0].cp + 80; } catch { /* no longer possible */ }
        o.threat = { label: label(t.move), still };
      } else if (t?.move && after) o.stops = await stopped(engine, a, t, after.cp, gain, check);
      if (top.length > 1) Object.assign(o, await instead(engine, before.fen, moves[i], top, popular(before.key), check, chosen.get(before.key)));
    }
    const pop = popular(before.key);
    if (!mine) o.share = i >= start && pop.n >= 20 ? pop.moves.find((x) => x.san === moves[i])?.share : undefined;
    const auto = idea(before.fen, moves[i], o), w = written.get(path), own = w && (w.length >= 60 || !byPos.has(k)) ? w : byPos.get(k);
    texts.push(own ? joined(own, auto) : auto); index.set(k, texts.length - 1);
    return texts.length - 1;
  }
  for (const { moves } of lines) { const n = []; for (let i = 0; i < moves.length; i++) n.push(await explain(moves, i)); notes.push(n); }
  return { texts, notes, cost };
}

/** Written notes come first. What the board adds is the part they leave out: a warning, or the rest of a short note. */
export function joined(own, auto) {
  if (own.length < 12) return auto;
  const warn = auto.match(/(Avoid|\S+ instead would) [^]*$/)?.[0], bad = auto.match(/It is a mistake[^]*$/)?.[0];
  const more = own.length < 60 ? (auto.replace(warn ?? bad ?? '\0', '').match(/[^ ][^]*?\.(?= [A-Z]|$)/g) ?? []).filter((x) => !/^(Answers|Blocks|The square is|\d+%)/.test(x) && !/ modest/.test(x) && !own.toLowerCase().includes(x.split(' ')[0].toLowerCase().slice(0, 4)) && !(/^(Takes|Trades|Recaptures)/.test(x) && /take|capture|trade/i.test(own)) && !(/^(Hits|Attacks)/.test(x) && /hit|attack|challenge/i.test(own))).slice(0, 2) : [];
  return [own, ...more, warn ?? (bad && !/mistake|loses|losing|greedy/i.test(own) ? bad : '')].filter(Boolean).join(' ');
}

/** Notes for one opening family, in neutral wording. shared: { texts, index } collects them across its lines. */
export async function openingNotes(moves, shared, { engine, popular, byPos, nodes = 20000, free = 8000 }) {
  const n = [], b = new Chess();
  let prev = null;
  for (const san of moves) {
    const fen = b.fen(), key = posKey(fen), k = `${key} ${san}`, m = b.move(san);
    if (!shared.index.has(k)) {
      const top = await engine.evaluate(fen, nodes, 3), after = b.isGameOver() ? null : (await engine.evaluate(b.fen(), nodes, 3))[0];
      const o = { you: null, prev, after, loss: after ? Math.max(0, top[0].cp + after.cp) : 0, punish: after?.pv, best: top[0].pv };
      if (after && !b.inCheck()) {
        const t = await freeMove(engine, b.fen(), m.color, free);
        if (t?.move && t.cp + after.cp > 160 && (t.move.captured || t.cp > 9000)) o.ownThreat = { to: t.move.to, label: t.move.san.includes('#') ? `mate with ${label(t.move)}` : label(t.move) };
      }
      if (o.loss < 60 && after && !new Chess(fen).inCheck()) {
        const t = await freeMove(engine, fen, m.color === 'w' ? 'b' : 'w', free);
        if (t?.move) o.stops = await stopped(engine, b, t, after.cp, t.cp + top[0].cp, free);
      }
      if (o.loss < 60 && top.length > 1 && !new Chess(fen).inCheck()) Object.assign(o, await instead(engine, fen, san, top, popular(key), nodes));
      const auto = idea(fen, san, o), own = byPos.get(k);
      shared.index.set(k, shared.texts.push(own ? joined(own, auto) : auto) - 1);
    }
    n.push(shared.index.get(k)); prev = m;
  }
  return n;
}

/** The notes of content/notes.txt by "position move". */
export const notesByPosition = (list) => new Map(list.map(({ moves, note }) => [`${fenAt(moves.slice(0, -1)).key} ${moves.at(-1)}`, note]));
