// What a student should take away when a line ends: how good the position is and what to do next.
import { Chess } from 'chess.js';
import { uci } from './ideas.mjs';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }, NAME = { n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
const lead = (n) => (n === 1 ? 'a pawn up' : n === 2 ? 'two pawns up' : n < 5 ? 'a piece up' : n < 8 ? 'far ahead in material' : 'completely winning');

/** @param c position with the opponent to move, @param you the student's colour, @param e engine line { cp, pv } for the side to move */
export function ending(c, you, e, written) {
  if (c.isCheckmate()) return 'That is checkmate. The game is over.';
  const cp = -e.cp, them = you === 'w' ? 'Black' : 'White';
  let up = 0;
  for (const r of c.board()) for (const q of r) if (q) up += (q.color === you ? 1 : -1) * VALUE[q.type];
  const score = e.cp < -9000 ? 'You have a forced mate.'
    : cp >= 250 ? `You are ${up >= 1 ? lead(up) : 'winning'}${up >= 1 && up < 8 ? ' and winning' : ''}.`
    : cp >= 90 ? `You are clearly better${up >= 1 ? ` and ${lead(up)}` : ''}.`
    : cp >= 30 ? `You are a little better${up >= 1 ? ` and ${lead(up)}` : ''}.`
    : cp > -45 ? `The position is level${up <= -1 ? ', because your active pieces make up for the material' : ''}.`
    : cp < -130 ? `${them} is better here, so this is a position to defend with care.`
    : `${them} is a little better, but your position is solid and easy to play.`;
  if (written) return `${score} ${written}`;
  const x = new Chess(c.fen()), next = [];
  for (const u of e.pv ?? []) {
    const m = uci(x, u);
    if (!m) break;
    if (m.color === you && !m.captured && !m.san.includes('+')) next.push(m);
    if (m.color === you && m.captured) break;
  }
  const say = (m) => `${you === 'b' ? '...' : ''}${m.san}${m.isKingsideCastle() || m.isQueensideCastle() ? ' to get the king safe' : ''}`;
  // The second move is only worth naming when it brings up another piece.
  const then = next.slice(1).find((m) => m.piece !== next[0].piece && !(m.piece !== 'p' && m.to[1] === (you === 'w' ? '1' : '8') && m.from[1] === m.to[1] && m.to[0] === 'f'));
  const home = you === 'w' ? '1' : '8', asleep = ['b', 'c', 'f', 'g'].map((f) => c.get(f + home)).filter((q) => q && q.color === you && 'nb'.includes(q.type));
  const plan = next.length ? then ? ` Good next moves are ${say(next[0])} and ${say(then)}.` : ` A good next move is ${say(next[0])}.` : '';
  const todo = asleep.length === 1 ? ` Your last undeveloped piece is the ${NAME[asleep[0].type]}.` : '';
  const rest = todo || plan ? '' : cp >= 250 ? ' Finish developing, avoid surprises and trade pieces.' : ' The opening is over. Bring your rooks to the open files and look for a target.';
  return `${score}${todo}${plan}${rest}`;
}
