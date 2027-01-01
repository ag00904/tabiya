// Rates the moves of one game from engine evaluations. Pure functions, so the unit tests can run them in Node.
import { Chess } from 'chess.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** Winning chances for White, 0 to 100 (the curve lichess fits to real games). */
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamp(cp, -1500, 1500))) - 1);

/** Most material the side to move can win by starting captures on a square. */
export function winnable(chess, square) {
  let m = null;
  // Cheapest piece first. Trying the capture is the quickest way to find out whether it is legal.
  for (const from of chess.attackers(square, chess.turn()).sort((a, b) => (VALUE[chess.get(a).type] || 99) - (VALUE[chess.get(b).type] || 99))) {
    try { m = chess.move({ from, to: square, promotion: 'q' }); break; } catch { /* pinned, or a king that would step into check */ }
  }
  if (!m) return 0;
  const net = VALUE[m.captured] - winnable(chess, square);
  chess.undo();
  return Math.max(0, net);
}

const flipTurn = (fen) => { const p = fen.split(' '); p[1] = p[1] === 'w' ? 'b' : 'w'; p[3] = '-'; return p.join(' '); };

/** The piece a move gives up, or null when it gives up nothing. Pawns do not count. */
export function sacrifice(fen, san) {
  const chess = new Chess(fen);
  const m = chess.move(san);
  let best = null;
  for (const row of chess.board()) for (const p of row) {
    if (!p || p.color !== m.color || p.type === 'p' || p.type === 'k') continue;
    const net = winnable(chess, p.square) - (m.captured ? VALUE[m.captured] : 0);
    if (net >= 2 && (!best || net > best.net)) best = { square: p.square, piece: p.type, net };
  }
  if (!best || m.promotion) return null;
  // Leaving something that was already lost is not a sacrifice, unless it is the queen.
  if (best.piece !== 'q') {
    const from = best.square === m.to ? m.from : best.square;
    try { if (winnable(new Chess(flipTurn(fen)), from) >= 2) return null; } catch { /* the flipped position is not legal */ }
  }
  return best;
}

function terminalCp(fen) {
  const c = new Chess(fen);
  return c.isCheckmate() ? (c.turn() === 'w' ? -10000 : 10000) : 0;
}

/** Accuracy per side, the way lichess computes it: sharp moments weigh more, and one blunder is not averaged away. */
export function accuracies(chances, accs, whiteFirst = true) {
  const size = clamp(Math.floor(accs.length / 10), 2, 8);
  const windows = Array.from({ length: Math.min(size, chances.length) - 2 }, () => chances.slice(0, size));
  for (let i = 0; i + size <= chances.length; i++) windows.push(chances.slice(i, i + size));
  const weights = windows.map((w) => { const m = mean(w); return clamp(Math.sqrt(mean(w.map((x) => (x - m) ** 2))), 0.5, 12); });
  return Object.fromEntries(['white', 'black'].map((side, s) => {
    const idx = accs.map((_, i) => i).filter((i) => (i % 2 === 0) === ((s === 0) === whiteFirst));
    if (!idx.length) return [side, null];
    const total = idx.reduce((t, i) => t + weights[i], 0);
    const weighted = idx.reduce((t, i) => t + accs[i] * weights[i], 0) / total;
    const harmonic = idx.length / idx.reduce((t, i) => t + 1 / Math.max(accs[i], 10), 0);
    return [side, (weighted + harmonic) / 2];
  }));
}

/** Rough playing strength of one game from the average loss, pulled towards the player's own rating when it is known. */
function strength(acpl, rating) {
  if (!rating) return 3100 * Math.exp(-0.01 * acpl);
  const expected = -100 * Math.log(Math.min(rating, 3100) / 3100);
  return rating * Math.exp(-0.005 * (acpl - expected));
}

/**
 * fens: every position, one more than sans. ucis and sans: the moves. evals: engine lines per position, best first.
 * book: whether each position is known theory. drawn: the game ended by repetition or the 50 move rule.
 */
export function rateGame({ fens, sans, ucis, evals, book = [], drawn = false, ratings = {} }) {
  const last = fens.length - 1;
  const cps = fens.map((f, i) => (i === last && drawn ? 0 : evals[i]?.length ? evals[i][0].cp : terminalCp(f)));
  const chances = cps.map(winPct);
  const whiteFirst = fens[0].split(' ')[1] === 'w';
  const moves = sans.map((san, i) => {
    const white = (i % 2 === 0) === whiteFirst, view = (x) => (white ? x : 100 - x);
    const before = view(chances[i]), after = view(chances[i + 1]);
    const lines = evals[i] ?? [], top = lines[0]?.pv[0] === ucis[i], ends = drawn && i + 1 === last;
    const loss = top && !ends ? 0 : Math.max(0, before - after);
    const other = lines.find((l) => l.pv[0] !== ucis[i]);
    const alt = other ? view(winPct(other.cp)) : null;
    return { cls: classify(), loss, white, acc: clamp(103.1668 * Math.exp(-0.04354415 * loss) - 3.1669 + 1, 0, 100) };

    function classify() {
      const chess = new Chess(fens[i]);
      const legal = chess.moves({ verbose: true });
      if (san.endsWith('#')) return sacrifice(fens[i], san) ? 'brilliant' : 'best';
      if (book[i + 1] && loss < 8) return 'book';
      if (legal.length === 1) return 'forced';
      // Special praise needs a sound move that is not made in a lost or already decided game.
      if (loss < 2 && after >= 50 && alt !== null && alt < 97) {
        if (sacrifice(fens[i], san)) return 'brilliant';
        const m = legal.find((x) => x.san === san);
        const free = m?.captured && winnable(chess, m.to) >= Math.min(3, VALUE[m.captured]);
        if (after - alt > 10 && !free) return 'great';
      }
      if (top || loss < 0.1) return 'best';
      return loss < 2 ? 'excellent' : loss < 5 ? 'good' : loss < 10 ? 'inaccuracy' : loss < 20 ? 'mistake' : 'blunder';
    }
  });
  const accuracy = accuracies(chances, moves.map((m) => m.acc), whiteFirst);
  const rating = Object.fromEntries(['white', 'black'].map((side) => {
    const losses = moves.flatMap((m, i) => (m.white === (side === 'white') ? [m.loss ? Math.max(0, (clamp(cps[i], -1000, 1000) - clamp(cps[i + 1], -1000, 1000)) * (m.white ? 1 : -1)) : 0] : []));
    return [side, losses.length < 10 ? null : Math.round(strength(mean(losses), ratings[side]) / 50) * 50];
  }));
  return { moves, chances, cps, accuracy, rating };
}
