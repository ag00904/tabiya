import { Chess, type Square } from 'chess.js';

const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' } as const;
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 } as const;
const CENTRE = ['d4', 'e4', 'd5', 'e5'];

/** Plain-language description of a move, worked out from the board. Used where no written note exists. */
export function explain(fen: string, san: string, previous?: string): string {
  const chess = new Chess(fen);
  const m = chess.move(san);
  const them = m.color === 'w' ? 'b' : 'w';
  if (chess.isCheckmate()) return 'Checkmate.';
  if (m.isKingsideCastle()) return 'Castles short. The king is safer and the rook joins the game.';
  if (m.isQueensideCastle()) return 'Castles long. The rook lands on the d-file at once.';

  const out: string[] = [];
  const recapture = m.captured && previous?.replace(/[+#]/g, '').endsWith(m.to) && previous.includes('x');
  if (recapture) out.push(`Recaptures on ${m.to}.`);
  else if (m.captured) out.push(`Takes the ${NAME[m.captured]} on ${m.to}.`);
  if (chess.inCheck()) out.push('Gives check, so the reply is forced.');

  // What does the moved piece now attack that matters?
  const hits: string[] = [];
  for (const row of chess.board()) for (const p of row) {
    if (!p || p.color !== them || p.type === 'k') continue;
    if (!chess.attackers(p.square, m.color).includes(m.to as Square)) continue;
    const loose = chess.attackers(p.square, them).length === 0;
    if (VALUE[p.type] > VALUE[m.piece] || loose) hits.push(`the ${NAME[p.type]} on ${p.square}`);
  }
  if (hits.length > 1) out.push(`Attacks ${hits.slice(0, 2).join(' and ')} at once.`);
  else if (hits.length) out.push(`Attacks ${hits[0]}.`);

  const home = m.color === 'w' ? '1' : '8';
  if (m.piece === 'p' && !m.captured) {
    const controls = CENTRE.filter((s) => chess.attackers(s as Square, m.color).includes(m.to as Square));
    if (CENTRE.includes(m.to)) out.push('Takes space in the centre.');
    else if (controls.length) out.push(`Fights for ${controls.join(' and ')}.`);
    else if ((m.from[0] === 'b' || m.from[0] === 'g') && /[36]/.test(m.to[1])) out.push('Prepares to develop the bishop on the long diagonal.');
    else if (m.from[0] === 'a' || m.from[0] === 'h') out.push('Takes a square away from the opponent\u2019s pieces on the wing.');
  } else if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === home) {
    const controls = CENTRE.filter((s) => chess.attackers(s as Square, m.color).includes(m.to as Square));
    out.push(`Develops the ${NAME[m.piece]}${controls.length ? `, watching ${controls.join(' and ')}` : ''}.`);
  } else if (!out.length) {
    out.push(m.to[1] === home && m.piece === 'r' && m.from[1] === home ? `Brings the rook to the ${m.to[0]}-file.` : m.to[1] === home ? `Steps back to ${m.to}.` : `Improves the ${NAME[m.piece]}.`);
  }
  return out.join(' ');
}
