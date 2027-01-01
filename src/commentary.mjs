// What the game review says about one move. Pure, so the unit tests can run it in Node.
import { Chess } from 'chess.js';
import { idea, whyBetter } from './ideas.mjs';
import { posKey } from './chesslib.mjs';
import { sacrifice } from './rate.mjs';
import { label, NAME, playOut, standing, uci, whatItWins, whyBad, WORTH } from './tactics.mjs';

/** Moves with numbers, for a line that starts at a half-move. */
const line = (fen, ucis, ply, n) => {
  const c = new Chess(fen), out = [];
  for (const u of ucis.slice(0, n)) {
    const m = uci(c, u); if (!m) break;
    const p = ply + out.length;
    out.push(p % 2 === 0 ? `${p / 2 + 1}. ${m.san}` : out.length ? m.san : `${(p + 1) / 2}... ${m.san}`);
  }
  return out.join(' ');
};
const last = (fens, sans, i) => (i > 0 ? new Chess(fens[i - 1]).move(sans[i - 1]) : null);

/**
 * @param g fens, sans and offset of the game, drawn, opening (names per position)
 * @param r result of rateGame
 * @param evals engine lines per position, White's view
 * @param notes written ideas by "position move", for known theory
 * Returns { why, better, played, best }: what the move does or what is wrong with it, why the engine's move is better, and
 * the two lines to look at. Only why is always there.
 */
export function commentary(g, r, evals, i, notes = {}) {
  const { cls, white } = r.moves[i], san = g.sans[i], sign = white ? 1 : -1, ply = g.offset + i, fen = g.fens[i], next = g.fens[i + 1];
  const top = evals[i]?.[0], after = evals[i + 1]?.[0], prev = last(g.fens, g.sans, i), reply = after?.pv ?? [];
  const own = top?.pv[0] === g.ucis[i], best = top && !own ? top.pv : null;
  const Me = white ? 'White' : 'Black', other = white ? 'Black' : 'White', mover = white ? 'w' : 'b';
  const about = (extra = {}) => idea(fen, san, { prev, after: after && { cp: -after.cp * sign, pv: reply }, ...extra });
  const ending = g.drawn && i === g.sans.length - 1;
  if (san.endsWith('#')) return { why: 'Checkmate. The king has no square left and nothing can block or capture.' };
  if (cls === 'forced') return { why: 'The only legal move.' };
  if (cls === 'book') {
    const name = g.opening?.[i + 1]?.name;
    return { why: `${notes[`${posKey(fen)} ${san}`] ?? about()} This is known theory${name ? `: ${name}` : ''}.` };
  }
  if (cls === 'brilliant') {
    const s = sacrifice(fen, san), took = new Chess(fen).move(san).captured, p = playOut(next, reply, mover);
    const n = p.net === null ? null : p.net + (took ? WORTH[took] : 0), taken = reply[0]?.slice(2, 4) === s.square;
    const point = after?.mate && after.mate * sign > 0 ? ` It forces mate in ${Math.abs(after.mate)}.`
      : !taken ? ` Taking it is not even ${other}'s best reply.`
        : n === null ? '' : n >= 1 ? ` ${Me} gets more back than it gives.` : n > -1 ? ` ${Me} gets the material back.` : ` ${Me} stays behind in material, but the attack is worth more.`;
    return { why: `Offers the ${NAME[s.piece]} on ${s.square}, and it works.${point}`, played: reply.length > 1 ? line(next, reply, ply + 1, 6) : undefined };
  }
  if (cls === 'great') {
    const alt = evals[i].find((l) => l.pv[0] !== g.ucis[i]), x = alt && new Chess(fen).move({ from: alt.pv[0].slice(0, 2), to: alt.pv[0].slice(2, 4), promotion: alt.pv[0][4] });
    const bad = x && whyBad(fen, x.san, { reply: alt.pv.slice(1), best: top.pv, mate: alt.mate && alt.mate * sign < 0 ? Math.abs(alt.mate) : 0 });
    return { why: `The one strong move here. ${about()}`, better: x ? `The next best move, ${label(x)}, is much weaker.${bad ? ` ${bad.text}` : ''}` : undefined };
  }
  if (cls === 'best' || cls === 'excellent' || cls === 'good') {
    if (cls !== 'good' || !best) return { why: about() };
    const b = new Chess(fen).move({ from: best[0].slice(0, 2), to: best[0].slice(2, 4), promotion: best[0][4] });
    return { why: about(), better: `${label(b)} was slightly better. ${whyBetter(fen, best, { prev }) ?? ''}`.trim(), best: line(fen, best, ply, 5) };
  }

  // ---- inaccuracies, mistakes and blunders
  const mateBefore = top?.mate && top.mate * sign > 0 ? Math.abs(top.mate) : 0, mateAgainst = after?.mate && after.mate * sign < 0 ? Math.abs(after.mate) : 0;
  const was = r.cps[i] * sign, now = r.cps[i + 1] * sign, from = standing(was), to = standing(now);
  const swing = from === to ? '' : ` ${Me} was ${from} before this move and is ${to} after it.`;
  const bad = reply.length ? whyBad(fen, san, { reply, best, mate: mateAgainst, loss: was - now }) : null;
  const gain = best && /^(wins|takes back)/.test(whatItWins(fen, best, null, prev) ?? '') ? playOut(fen, best, mover).net : null;
  const missed = !mateAgainst && !(mateBefore && !(after?.mate && after.mate * sign > 0)) && gain !== null && gain >= 1 && !(bad && bad.kind !== 'position') ? gain : 0;
  const b = best && new Chess(fen).move({ from: best[0].slice(0, 2), to: best[0].slice(2, 4), promotion: best[0][4] });
  let why;
  if (ending) why = 'This lets the game end in a draw.';
  else if (mateBefore && !(after?.mate && after.mate * sign > 0) && !mateAgainst) why = `This misses a forced mate in ${mateBefore}.`;
  else if (bad && bad.kind !== 'position') why = bad.text;
  else if (missed && prev?.captured && b.to === prev.to) why = `This does not take back on ${b.to}, so ${Me} stays behind.`;
  else if (missed) why = `This misses the chance to win ${missed >= 2.5 ? 'a piece or more' : missed >= 1.5 ? 'material' : 'a pawn'} with ${label(b)}.`;
  else if (bad) why = bad.text;
  else {
    const x = reply[0] && uci(new Chess(next), reply[0]), m = new Chess(fen).move(san), free = playOut(next, reply, mover).net;
    const plan = x && whyBetter(next, reply, { prev: m });
    if (!x) why = 'This gives away part of the position.';
    else if (m.captured && x.to === m.to) why = `This trade suits ${other}, who has the better game after ${label(x)}.`;
    else why = `${free !== null && free > -1 ? `It costs no material, but ${label(x)} is a good answer for ${other}.` : `${label(x)} is a strong answer.`} ${plan ?? ''}`.trim();
  }
  let better;
  if (b) better = mateBefore ? `${label(b)} ${mateBefore === 1 ? 'was mate at once' : `starts a mate in ${mateBefore}`}.` : `${label(b)} was better. ${whyBetter(fen, best, { bad, prev }) ?? ''}`.trim();
  return { why: `${why}${mateAgainst || (mateBefore && ending) ? '' : swing}`, better, played: reply.length > 1 ? line(next, reply, ply + 1, 5) : undefined, best: best ? line(fen, best, ply, mateBefore ? 9 : 5) : undefined };
}
