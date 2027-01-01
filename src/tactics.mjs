// Works out from the board and an engine line what a move loses or wins, and how. No engine runs here, so the
// browser, the build scripts and the unit tests share it. Lines are UCI moves, as Stockfish prints them.
import { Chess } from 'chess.js';
import { winnable } from './rate.mjs';

export const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const WORTH = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const FILES = 'abcdefgh';
export const other = (c) => (c === 'w' ? 'b' : 'w');
export const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
export const colour = (c) => (c === 'w' ? 'White' : 'Black');
export const uci = (chess, u) => { try { return chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { return null; } };
/** Black moves are written with dots, as in chess books. */
export const label = (m) => (m.color === 'w' ? m.san : `...${m.san}`);
const all = (chess) => chess.board().flat().filter(Boolean);
const the = (p) => `the ${NAME[p.type]} on ${p.square}`;

export function balance(chess, c) {
  return all(chess).reduce((s, p) => s + (p.color === c ? 1 : -1) * WORTH[p.type], 0);
}
/** Nothing is waiting to be captured for free, so counting the pieces gives an honest answer. */
function settled(chess) {
  if (chess.inCheck()) return chess.isCheckmate();
  return all(chess).every((p) => p.color === chess.turn() || p.type === 'k' || winnable(chess, p.square) === 0);
}

const NEAR = 7; // half-moves a reader can follow; what happens later is not put into words
/**
 * Plays a line out. net is the material colour c has gained once the dust settles within the first few moves, or null if the
 * line is still in the middle of a fight there or the rest of it turns the result around. end is where net was counted.
 */
export function playOut(fen, line, c) {
  const chess = new Chess(fen), start = balance(chess, c), moves = [];
  let net = null, end = 0, later = null;
  for (const u of line ?? []) { const m = uci(chess, u); if (!m) break; moves.push(m); }
  const mate = chess.isCheckmate(), calm = (k) => moves[k] && moves[k + 1] && !moves[k].captured && !moves[k + 1].captured;
  moves.forEach((m, i) => {
    const a = new Chess(m.after);
    // Quiet when nothing hangs, or when the engine itself goes on without capturing anything.
    if (!settled(a) && !(calm(i + 1) && !a.inCheck())) return;
    later = balance(a, c) - start;
    if (i < NEAR) { net = later; end = i + 1; }
  });
  if (net && Math.sign(later) !== Math.sign(net)) net = null;
  return { moves, net, end, fen: end ? moves[end - 1].after : fen, mate };
}

/** An enemy piece that the slider on a square pins to a more valuable one. */
export function pinBy(chess, from) {
  const p = chess.get(from), diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]], straight = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const dirs = { b: diag, r: straight, q: [...diag, ...straight] }[p?.type];
  if (!dirs) return null;
  for (const [dx, dy] of dirs) {
    let x = FILES.indexOf(from[0]) + dx, y = +from[1] + dy, first = null;
    while (x >= 0 && x < 8 && y >= 1 && y <= 8) {
      const q = chess.get(FILES[x] + y);
      if (q) {
        if (q.color === p.color) break;
        if (!first) { if (q.type === 'k' || q.type === 'p') break; first = { ...q, square: FILES[x] + y }; } else {
          if (q.type === 'k' || (q.type === 'q' && first.type !== 'q' && p.type !== 'q')) return { pinned: first, to: q.type, square: FILES[x] + y };
          break;
        }
      }
      x += dx; y += dy;
    }
  }
  return null;
}

/** The capture in a line that wins material for the side that starts it, and its place in the line. */
function prize(moves, end) {
  for (let i = 0; i < end; i += 2) {
    const m = moves[i], back = moves[i + 1];
    if (m.promotion && back?.to !== m.to) return { m, i, kept: true };
    if (!m.captured) continue;
    const returned = back?.captured && back.to === m.to ? WORTH[back.captured] : 0;
    // Taking back a piece that was just lost is only part of a trade.
    const lost = i && moves[i - 1].captured && moves[i - 1].to === m.to ? WORTH[moves[i - 1].captured] : 0;
    if (WORTH[m.captured] - returned - lost > 0) return { m, i, kept: !returned };
  }
  return null;
}

/** Pieces a move hits that the other side has to worry about. The king counts when it is in check. */
function targets(chess, m) {
  return all(chess).filter((p) => p.color !== m.color && chess.attackers(p.square, m.color).includes(m.to)
    && (p.type === 'k' || (p.type !== 'p' && WORTH[p.type] > WORTH[m.piece]) || !chess.attackers(p.square, p.color).length));
}

/** How a line wins material, told from its first move. "wins" is left to the caller when nothing clearer can be said. */
function how(line) {
  const { moves, end } = line, r = moves[0], hit = prize(moves, end);
  // A pawn that falls only after several quiet moves is a plan, not a tactic.
  if (!hit || (hit.i > 4 && Math.abs(line.net) < 2.5)) return null;
  const { m: k, i } = hit, a = new Chess(r.after), prey = k.captured ? `the ${NAME[k.captured]} on ${k.to}` : null;
  if (!prey) return { text: `${label(r)} ${i ? 'clears the way for a pawn to queen' : 'makes a new queen'}`, k, i };
  if (i === 0) return { text: null, k, i, prey, kept: hit.kept };
  const aim = targets(a, r), fork = aim.length > 1 && k.from === r.to && aim.some((p) => p.square === k.to);
  if (fork) return { text: `${label(r)} forks ${list(aim.sort((x, y) => (y.square === k.to ? 0 : WORTH[y.type] || 99) - (x.square === k.to ? 0 : WORTH[x.type] || 99)).slice(0, 3).map(the))}, and ${the({ type: k.captured, square: k.to })} falls`, k, i, prey };
  const pin = pinBy(a, r.to);
  if (pin && pin.pinned.square === k.to) return { text: `${label(r)} pins ${the(pin.pinned)} to the ${NAME[pin.to]}, and it cannot be saved`, k, i, prey };
  const b = new Chess(r.before), was = b.attackers(k.to, r.color), now = a.attackers(k.to, r.color), there = a.get(k.to);
  if (there && there.color !== r.color && there.type === k.captured) {
    if (k.from === r.to && now.includes(r.to)) {
      const moved = moves.slice(1, i).some((x) => x.to === k.to);
      if (!moved) return { text: r.captured ? null : `${label(r)} attacks ${prey}, and it cannot be saved${a.inCheck() ? ' because the check comes first' : ''}`, k, i, prey };
    }
    if (k.from !== r.to && now.includes(k.from) && !was.includes(k.from)) return { text: `${label(r)} uncovers an attack on ${prey}`, k, i, prey };
    if (a.inCheck() && was.includes(k.from)) return { text: `${label(r)} comes with check, so there is no time to save ${prey}`, k, i, prey };
  }
  // The attacked piece ran, and was caught on its new square.
  const ran = moves.slice(1, i).find((x) => x.to === k.to && x.piece === k.captured);
  if (ran && !ran.captured && targets(a, r).some((p) => p.square === ran.from)) return { text: `${label(r)} chases the ${NAME[k.captured]}, which has no safe square`, k, i, prey };
  return { text: null, k, i, prey };
}

const amount = (n) => (n >= 8 ? 'the queen' : n >= 4.5 ? 'a rook' : n >= 2.5 ? 'a piece' : n >= 1.5 ? 'material' : 'a pawn');
const shown = (moves, n) => list(moves.slice(0, n).map(label));

const LEVELS = [[700, 'winning easily'], [300, 'winning'], [150, 'clearly better'], [50, 'a little better'], [-50, 'level'], [-150, 'a little worse'], [-300, 'clearly worse'], [-700, 'losing']];
/** The size of an advantage in words, from the view of the side it is given for. */
export const standing = (cp) => LEVELS.find(([x]) => cp >= x)?.[1] ?? 'completely lost';

const pawnsOn = (chess, c) => { const n = Array(8).fill(0); for (const p of all(chess)) if (p.type === 'p' && p.color === c) n[FILES.indexOf(p.square[0])]++; return n; };
const passed = (chess, c) => all(chess).filter((p) => p.type === 'p' && p.color === c && !all(chess).some((q) => q.type === 'p' && q.color !== c
  && Math.abs(FILES.indexOf(q.square[0]) - FILES.indexOf(p.square[0])) < 2 && (+q.square[1] - +p.square[1]) * (c === 'w' ? 1 : -1) > 0)).map((p) => p.square);
const canCastle = (chess, c) => { const r = chess.getCastlingRights(c); return r.k || r.q; };
const asleep = (chess, c) => all(chess).filter((p) => p.color === c && 'nb'.includes(p.type) && p.square[1] === (c === 'w' ? '1' : '8')).length;

/**
 * Why a move is bad: what the answer wins and what about the move allowed it.
 * @param fen position before the move
 * @param san the move
 * @param o.reply the engine's line after the move, starting with the opponent's answer
 * @param o.best the engine's line from the position before the move
 * @param o.mate moves until mate against the mover, if it is forced
 * @param o.loss centipawns the move gives away
 * Returns { text, kind, net, key } where key is the piece that is lost, or null when the board gives no clear reason.
 */
export function whyBad(fen, san, { reply, best, mate, loss = 0 } = {}) {
  const b = new Chess(fen), a = new Chess(fen), m = a.move(san), c = m.color, e = other(c), Me = colour(c), Them = colour(e);
  const line = playOut(m.after, reply, c), r = line.moves[0];
  if (!r) return null;
  if (mate || line.mate) return { kind: 'mate', net: -99, text: mateText(line, mate) };
  const gained = m.captured ? WORTH[m.captured] : 0, net = line.net === null ? null : line.net + gained;
  const ideal = best?.length ? playOut(fen, best, c).net : null;

  // ---- material
  const w = net !== null && net <= -1 && (ideal === null || net <= ideal - 1) ? how(line) : null;
  if (w) {
    const { k, i } = w, key = w.prey && { square: k.to, type: k.captured, by: k.from };
    const lost = amount(-net), out = (kind, text) => ({ kind, net, key, text: text.replace(/([^.])$/, '$1.') });
    const total = WORTH[k.captured ?? 'q'] > -net + 1.5 ? ` In the end it costs ${Me} ${lost}.` : '';
    if (i === 0 && w.prey && !(k.to === m.to && m.captured && WORTH[k.captured] <= gained)) {
      const piece = `the ${NAME[k.captured]}`;
      const taker = `the ${NAME[k.piece]} on ${k.from}`, back = line.moves[1]?.captured && line.moves[1].to === k.to;
      if (k.to === m.to) {
        if (m.captured && WORTH[k.captured] > gained) return out('gives', `${Me} gives up ${piece} for ${m.captured === 'p' ? 'only a pawn' : `the ${NAME[m.captured]}`}, because ${label(k)} takes back.`);
        if (!m.captured) return out('en-prise', `The ${NAME[m.piece]} can be taken on ${m.to} by ${taker}${back ? `, and getting the ${NAME[k.piece]} back is not enough` : a.attackers(k.to, c).length ? '' : ', and nothing protects it there'}.${total}`);
      }
      const guard = b.attackers(k.to, c).includes(m.from) && !a.attackers(k.to, c).includes(m.to);
      const attacked = b.attackers(k.to, e).includes(k.from);
      if (guard) return out('unguards', `The ${NAME[m.piece]} on ${m.from} was protecting ${w.prey}. Now that it has moved away, ${label(k)} wins ${k.captured === 'p' ? 'the pawn' : 'it'}.${total}`);
      if (attacked) {
        const before = winnableFor(fen, k.to, e) > 0;
        return out('leaves', before ? `${w.prey[0].toUpperCase()}${w.prey.slice(1)} was already under attack from ${taker}, and this move does nothing about it: ${label(k)} takes it.${total}` : `It allows ${label(k)}, which wins ${w.prey}.${total}`);
      }
      if (between(k.from, k.to).includes(m.from)) return out('opens', `Moving the ${NAME[m.piece]} opens the line from ${taker} to ${w.prey}, and ${label(k)} takes it.${total}`);
      return out('allows', `It allows ${label(k)}, which wins ${w.prey}.${total}`);
    }
    if (w.text) return out('tactic', `${total ? w.text.replace(/, and it cannot be saved.*$/, '') : w.text}.${total}`);
    return out('line', i < 2 ? `${label(r)} is a strong answer and costs ${Me} ${lost}.` : `${label(r)} is strong: after ${shown(line.moves, i + 1)}, ${Me} has lost ${lost}.`);
  }

  // ---- no material goes, so look at the king, time and pawns
  const pos = (text) => ({ kind: 'position', net, key: null, text });
  const end = new Chess(line.fen), good = best?.length ? playOut(fen, best, c) : null, goodEnd = good && new Chess(good.fen);
  const b0 = best?.[0] && uci(new Chess(fen), best[0]);
  if (canCastle(b, c) && !canCastle(a, c) && !/^O-O/.test(san)) return pos(`${Me} gives up the right to castle, so the king stays in the middle where it can be attacked.`);
  if (a.inCheck() === false && r.san.includes('+') && canCastle(a, c) && line.moves[1]?.piece === 'k' && !/^O-O/.test(line.moves[1].san)) return pos(`${label(r)} forces the king to move, so ${Me} can no longer castle.`);
  // Lost time and pawn structure are small things. They do not explain a position that falls apart.
  if (loss > 150) return null;
  const second = line.moves[1];
  if (m.piece !== 'p' && m.piece !== 'k' && second?.from === m.to && !r.captured && (r.piece === 'p' || WORTH[r.piece] < WORTH[m.piece] || !a.attackers(m.to, c).length) && new Chess(r.after).attackers(m.to, e).includes(r.to)) {
    return pos(`The ${NAME[m.piece]} is not stable on ${m.to}: ${label(r)} attacks it, and ${Me} has to spend another move on it.`);
  }
  const mine = pawnsOn(end, c), old = pawnsOn(b, c), ideal2 = goodEnd && pawnsOn(goodEnd, c);
  const twin = mine.findIndex((n, f) => n > 1 && n > old[f] && !(ideal2 && ideal2[f] > 1));
  const when = twin < 0 ? 0 : line.moves.findIndex((x) => pawnsOn(new Chess(x.after), c)[twin] >= mine[twin]) + 1;
  if (when > 0 && when <= 5) return pos(when === 1 && pawnsOn(a, c)[twin] >= mine[twin] ? `It leaves ${Me} with doubled pawns on the ${FILES[twin]}-file, which cannot protect each other.` : `After ${shown(line.moves, when)}, ${Me} is left with doubled pawns on the ${FILES[twin]}-file, which cannot protect each other.`);
  const runs = passed(end, e).find((s) => !passed(b, e).includes(s) && !(goodEnd && passed(goodEnd, e).includes(s)));
  if (runs && all(b).filter((p) => 'nbrq'.includes(p.type)).length < 9) return pos(`It lets ${Them} get a passed pawn on ${runs}, which no pawn can stop any more.`);
  const king = all(b).find((p) => p.type === 'k' && p.color === c).square, near = Math.abs(FILES.indexOf(king[0]) - FILES.indexOf(m.from[0])) < 2;
  const queens = all(b).some((p) => p.type === 'q' && p.color === e);
  if (m.piece === 'p' && near && queens && !'de'.includes(m.from[0]) && king[1] === (c === 'w' ? '1' : '8') && !m.captured && b0?.san !== san) return pos(`It loosens the pawns around ${Me}'s own king${r.captured ? '' : `, and ${label(r)} is a good answer`}.`);
  const home = c === 'w' ? '1' : '8', sleeping = asleep(b, c);
  if (sleeping >= 2 && +fen.split(' ')[5] <= 12 && b0) {
    const wakes = ('nb'.includes(b0.piece) && b0.from[1] === home) || /^O-O/.test(b0.san);
    if (wakes && m.piece !== 'p' && m.from[1] !== home && !m.captured) return pos(`It moves the same ${NAME[m.piece]} again while ${sleeping} of ${Me}'s knights and bishops have not moved yet.`);
    if (wakes && m.piece === 'q') return pos(`It brings the queen out while ${sleeping} of ${Me}'s knights and bishops have not moved yet.`);
  }
  return null;
}

function mateText(line, n) {
  const r = line.moves[0], last = line.moves.at(-1);
  const N = n ?? Math.ceil(line.moves.length / 2);
  if (N === 1 || (line.mate && line.moves.length === 1)) return `It allows ${label(r)}, which is checkmate${backRank(r) ? ' on the back rank, because the king has no way out behind its own pawns' : ''}.`;
  const how = line.mate && backRank(last) ? ' The king is trapped behind its own pawns.' : '';
  return `It allows a forced mate in ${N}, starting with ${label(r)}${line.mate && line.moves.length <= 5 ? `: ${shown(line.moves, 5)}` : ''}.${how}`;
}
function backRank(m) {
  if (!'rq'.includes(m.promotion ?? m.piece)) return false;
  const c = new Chess(m.after), k = all(c).find((p) => p.type === 'k' && p.color !== m.color).square, home = m.color === 'w' ? '8' : '1', up = m.color === 'w' ? '7' : '2';
  const f = FILES.indexOf(k[0]);
  return k[1] === home && m.to[1] === home && [f - 1, f, f + 1].filter((x) => x >= 0 && x < 8).every((x) => { const p = c.get(FILES[x] + up); return p && p.color !== m.color; });
}
/** Squares strictly between two squares on one line. */
function between(a, b) {
  const x = FILES.indexOf(a[0]), y = +a[1], X = FILES.indexOf(b[0]), Y = +b[1], dx = Math.sign(X - x), dy = Math.sign(Y - y), out = [];
  if (!(x === X || y === Y || Math.abs(X - x) === Math.abs(Y - y))) return out;
  for (let i = x + dx, j = y + dy; i !== X || j !== Y; i += dx, j += dy) out.push(FILES[i] + j);
  return out;
}
/** What colour c could win on a square if it were to move. */
function winnableFor(fen, square, c) {
  const p = fen.split(' ');
  if (p[1] !== c) { p[1] = c; p[3] = '-'; }
  try { return winnable(new Chess(p.join(' ')), square); } catch { return 0; }
}

/**
 * What a strong move wins or saves, in a phrase that follows its name ("wins the pawn on e5, ..."). Null when it is about neither.
 * @param bad result of whyBad for the move that was played instead
 */
export function whatItWins(fen, line, bad, prev) {
  const b = new Chess(fen), c = b.turn(), p = playOut(fen, line, c), m = p.moves[0];
  if (!m) return null;
  const a = new Chess(m.after);
  if (p.mate && p.moves.length === 1) return 'is checkmate';
  if (m.captured && prev?.captured && prev.to === m.to) return `takes back on ${m.to}`;
  if (p.net !== null && p.net >= 1) {
    const w = how(p);
    if (w?.text) return w.k.captured ? `wins ${amount(p.net)}: ${w.text.replace(`${label(m)} `, 'it ')}` : w.text.replace(`${label(m)} `, '');
    if (w?.i === 0) return `wins ${w.prey}${b.attackers(m.to, other(c)).length ? p.moves[1]?.to === m.to ? `, which is worth more than the ${NAME[m.piece]} that takes it` : '' : ', which nothing protects'}`;
    if (w) return `wins ${amount(p.net)} by force: ${shown(p.moves, w.i + 1)}`;
  }
  const k = bad?.key;
  if (k && b.get(k.square)?.color === c && b.get(k.square).type === k.type) {
    const it = `the ${NAME[k.type]}`;
    if (m.from === k.square) return `moves ${it} out of danger`;
    if (m.to === k.by && m.captured) return `removes the ${NAME[m.captured]} on ${m.to} that was attacking ${it} on ${k.square}`;
    if (a.attackers(k.square, c).includes(m.to) && !b.attackers(k.square, c).includes(m.from)) return `protects ${it} on ${k.square}`;
    if (between(k.by, k.square).includes(m.to)) return `blocks the attack on ${it} on ${k.square}`;
  }
  return null;
}
