// All lines of a course as one tree of positions, so a move can be right without belonging to one chosen line.
import { Chess } from 'chess.js';
import { epd } from './chesslib.mjs';

export const START = epd(new Chess().fen());

/**
 * Lines that reach the same position by different move orders meet in one node.
 * Each node holds the moves the lines play from there and the lines that stop there.
 */
export function buildTree(lines) {
  const tree = new Map(), keys = new Map([['', START]]);
  const node = (k) => { let n = tree.get(k); if (!n) tree.set(k, n = { moves: new Map(), ends: [] }); return n; };
  for (const line of lines) {
    let path = '', chess = null;
    line.moves.forEach((san, ply) => {
      const at = node(keys.get(path)), next = path ? `${path} ${san}` : san;
      if (!keys.has(next)) {
        if (!chess) { chess = new Chess(); for (const m of line.moves.slice(0, ply)) chess.move(m); }
        chess.move(san);
        keys.set(next, epd(chess.fen()));
      } else chess = null;
      const m = at.moves.get(san) ?? { san, weight: 0, uses: [] };
      m.weight += line.weight || 0.002;
      m.uses.push({ line, ply });
      at.moves.set(san, m);
      path = next;
    });
    node(keys.get(path)).ends.push(line);
  }
  return tree;
}

/** The moves from a position, the most played first. */
export const movesAt = (tree, fen) => [...(tree.get(epd(fen))?.moves.values() ?? [])].sort((a, b) => b.weight - a.weight);

/**
 * Everything known from a position: the course's own moves, those of further lines that began with the same moves,
 * and moves that lead back into the course by another order.
 */
export function knownMoves(tree, more, path, fen) {
  const own = movesAt(tree, fen), seen = new Map();
  for (const line of more) {
    const san = line.moves[path.length];
    if (!san || own.some((m) => m.san === san) || !path.every((m, i) => line.moves[i] === m)) continue;
    const m = seen.get(san) ?? { san, weight: 0, uses: [] };
    m.weight += 0.002;
    m.uses.push({ line, ply: path.length });
    seen.set(san, m);
  }
  const back = new Chess(fen).moves({ verbose: true }).filter((m) => !seen.has(m.san) && !own.some((x) => x.san === m.san) && tree.has(epd(m.after)))
    .map((m) => ({ san: m.san, weight: 0, uses: [] }));
  return { own, more: [...seen.values()].sort((a, b) => b.weight - a.weight), back };
}

/** The use of a move whose line was reached by exactly these moves, or else by another move order. */
export const useOf = (move, path) => move.uses.find((u) => path.every((m, i) => u.line.moves[i] === m) && u.ply === path.length) ?? move.uses[0];

/** Picks the opponent's move: common ones more often, and ones already met less often, so every round differs. */
export function pickReply(moves, met = () => 0, random = Math.random) {
  const w = moves.map((m) => Math.sqrt(m.weight) / (1 + 2 * met(m.san)) ** 2);
  let r = random() * w.reduce((a, b) => a + b, 0);
  return moves[w.findIndex((x) => (r -= x) < 0)] ?? moves[0];
}
