// Explains the idea behind a move from the board, the engine's plan and what people really play.
import { Chess } from 'chess.js';
import { colour, FILES, label, list, NAME, other, pinBy, uci, whatItWins, whyBad } from './tactics.mjs';

export { label, uci } from './tactics.mjs';
const VAL = { p: 1, n: 3, b: 3.2, r: 5, q: 9, k: 100 };
const CENTRE = ['d4', 'e4', 'd5', 'e5'];
const pick = (seed, options) => options[[...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % options.length];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

function material(chess, c) {
  let s = 0;
  for (const r of chess.board()) for (const p of r) if (p && p.type !== 'k') s += (p.color === c ? 1 : -1) * VAL[p.type];
  return s;
}
const pieces = (chess, c) => chess.board().flat().filter((p) => p && p.color === c);
const onFile = (chess, f) => chess.board().flat().filter((p) => p && p.square[0] === f);
const isLoose = (chess, sq, c) => chess.attackers(sq, other(c)).length > 0 && chess.attackers(sq, c).length === 0;
/** Under real attack: by something cheaper, or attacked more often than defended. */
function inDanger(chess, sq, c) {
  const p = chess.get(sq), att = chess.attackers(sq, other(c));
  if (!p || !att.length) return null;
  const cheap = att.map((a) => chess.get(a)).sort((a, b) => VAL[a.type] - VAL[b.type])[0];
  const from = att.find((a) => chess.get(a).type === cheap.type);
  if (VAL[cheap.type] < VAL[p.type] - 0.5 || chess.attackers(sq, c).length === 0) return { type: cheap.type, from };
  return att.length > chess.attackers(sq, c).length ? { type: cheap.type, from } : null;
}

const clearToCastle = (chess, c) => {
  const r = c === 'w' ? '1' : '8', k = chess.get(`e${r}`);
  return k?.type === 'k' && k.color === c && !chess.get(`f${r}`) && !chess.get(`g${r}`) && chess.getCastlingRights(c).k;
};
const enemyPawnCanHit = (chess, sq, c) => {
  const f = FILES.indexOf(sq[0]), y = +sq[1], d = c === 'w' ? 1 : -1;
  return pieces(chess, other(c)).some((p) => p.type === 'p' && Math.abs(FILES.indexOf(p.square[0]) - f) === 1 && (+p.square[1] - y) * d > 0);
};

/** Short reason for a planned move, used in "next comes ..." sentences. Null when there is nothing clear to say. */
function purpose(before, m, now = before, skip = null) {
  const there = (p) => { const q = now.get(p.square); return q && q.type === p.type && q.color === p.color; };
  const a = new Chess(m.after), c = m.color;
  if (m.isKingsideCastle() || m.isQueensideCastle()) return 'to get the king safe';
  if (a.isCheckmate()) return 'which is mate';
  if (m.captured) {
    if (!there({ square: m.to, type: m.captured, color: other(c) })) return null;
    if (m.captured === m.piece && m.piece !== 'p') return m.piece === 'q' ? 'offering to trade queens' : `trading a pair of ${NAME[m.piece]}s`;
    return m.piece === 'p' && m.captured === 'p' ? `trading pawns on ${m.to}` : m.captured === 'p' ? `taking the pawn on ${m.to}` : `taking the ${NAME[m.captured]} on ${m.to}`;
  }
  if (m.piece === 'p') {
    const hit = a.board().flat().filter((p) => p && p.color !== c && there(p) && a.attackers(p.square, c).includes(m.to));
    const big = hit.find((p) => p.type !== 'p');
    if (big) return `chasing the ${NAME[big.type]} on ${big.square}`;
    if (hit.length) return `striking at ${hit[0].square}`;
    if (CENTRE.includes(m.to)) return 'taking more of the centre';
    const own = a.board().flat().find((p) => p && p.color === c && p.type === 'p' && CENTRE.includes(p.square) && a.attackers(p.square, c).includes(m.to));
    if (own) return `supporting the pawn on ${own.square}`;
    if (/[ah]/.test(m.from[0]) && /[36]/.test(m.to[1])) return `taking ${taken(m.to, c)[0]} away from ${colour(other(c))}'s pieces`;
    return null;
  }
  const pin = pinBy(a, m.to, c);
  if (pin && there(pin.pinned) && skip !== pin.pinned.square) return `pinning the ${NAME[pin.pinned.type]} on ${pin.pinned.square}`;
  if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === (c === 'w' ? '1' : '8')) {
    const f = m.before.split(' ')[2], may = c === 'w' ? f.includes('K') : f.includes('k');
    return may && !clearToCastle(new Chess(m.before), c) && clearToCastle(a, c) ? `bringing the ${NAME[m.piece]} out so that the king can castle` : `bringing the ${NAME[m.piece]} out`;
  }
  if (m.piece === 'r' && !onFile(a, m.to[0]).some((p) => p.type === 'p' && p.color === c)) return `putting a rook on the ${m.to[0]}-file`;
  const t = a.board().flat().find((p) => p && p.color !== c && p.type !== 'k' && there(p) && skip !== p.square && a.attackers(p.square, c).includes(m.to) && (VAL[p.type] > VAL[m.piece] || !a.attackers(p.square, p.color).length));
  if (t) return `hitting the ${NAME[t.type]} on ${t.square}`;
  // Nothing is hit, so see what the piece guards or presses on in the centre.
  const seen = (colourOf, types) => a.board().flat().find((p) => p && p.color === colourOf && types.includes(p.type) && there2(p) && a.attackers(p.square, c).includes(m.to) && !new Chess(m.before).attackers(p.square, c).includes(m.from));
  const press = seen(other(c), 'p'), guard = seen(c, 'p');
  if (press && CENTRE.includes(press.square)) return `adding pressure on the pawn on ${press.square}`;
  if (guard && a.attackers(guard.square, other(c)).length) return `protecting the pawn on ${guard.square}`;
  if (m.piece === 'n' && CENTRE.includes(m.to)) return 'putting the knight in the middle of the board';
  return m.piece === 'r' && 'de'.includes(m.to[0]) && m.from[0] !== m.to[0] ? `putting a rook behind the ${m.to[0]}-pawn` : null;

  function there2(p) { const q = now.get(p.square); return q && q.type === p.type && q.color === p.color; }
}
/** Squares a pawn takes away from the other side's pieces. */
const taken = (sq, c) => [-1, 1].map((d) => FILES[FILES.indexOf(sq[0]) + d]).filter(Boolean).map((f) => f + (+sq[1] + (c === 'w' ? 1 : -1)));
/** What a piece does to the centre squares it sees: supports an own pawn, presses on an enemy one, or controls an empty square. */
function grip(a, from, c, my) {
  const saw = CENTRE.filter((q) => a.attackers(q, c).includes(from)), at = (q) => a.get(q);
  const own = saw.filter((q) => at(q)?.color === c && at(q).type === 'p'), foe = saw.filter((q) => at(q)?.color === other(c)), free = saw.filter((q) => !at(q));
  return [foe.length && `puts pressure on ${list(foe.map((q) => `the ${NAME[at(q).type]} on ${q}`))}`, own.length && `supports ${my} ${own.length > 1 ? 'pawns' : 'pawn'} on ${list(own)}`, free.length && `controls ${list(free)}`].filter(Boolean).slice(0, 2);
}

/**
 * @param fen position before the move
 * @param san the move
 * @param o.prev the move just before, if any
 * @param o.you colour of the student ('w' | 'b'), or null for neutral wording
 * @param o.after engine line after the move, from the other side's view: { cp, pv }
 * @param o.threat what the other side would do with a free move: { san, gain, still } (still: possible and strong after the move)
 * @param o.ownThreat what this move threatens: { uci, gain }
 * @param o.loss centipawns this move gives away
 * @param o.punish best answer to a mistake, UCI line
 * @param o.trap { san, share, loss, line } a popular move that goes wrong here
 * @param o.only { san, loss, line } the next best move, when it is much worse than this one
 * @param o.stops { san } what the other side would play with a free move, when this move takes the strength out of it
 * @param o.best the engine's line from the position before the move
 * @param o.share share of real games with this move
 */
export function idea(fen, san, o = {}) {
  const b = new Chess(fen), a = new Chess(fen);
  const m = a.move(san), c = m.color, e = other(c);
  const mine = o.you === c, theirs = o.you && !mine;
  const Me = colour(c), Them = colour(e);
  const my = mine ? 'your' : `${Me}'s`, their = theirs ? 'your' : `${Them}'s`;
  const They = theirs ? 'You' : Them;
  const out = [];
  const told = () => o.ownThreat && hits.some((p) => o.ownThreat.to === p.square);
  if (a.isCheckmate()) return 'Checkmate. The king has no square left and nothing can block or capture.';

  const home = c === 'w' ? '1' : '8';
  const danger = m.piece === 'k' ? null : inDanger(b, m.from, c);
  const recapture = m.captured && o.prev?.captured && o.prev.to === m.to;
  const pin = pinBy(a, m.to, c);
  const hits = a.board().flat().filter((p) => p && p.color === e && p.type !== 'k' && a.attackers(p.square, c).includes(m.to)
    && (VAL[p.type] > VAL[m.piece] + 0.5 || (a.attackers(p.square, e).length === 0)) && !(m.piece === 'p' && p.type === 'p'));
  const saved = pieces(b, c).filter((p) => p.square !== m.from && p.type !== 'k' && inDanger(b, p.square, c) && !inDanger(a, p.square, c) && a.attackers(p.square, c).includes(m.to));
  const line = new Chess(m.after), pv = [];
  for (const u of o.after?.pv ?? []) { const x = uci(line, u); if (!x) break; pv.push(x); }
  const even = pv.slice(0, pv.length - (pv.length % 2)), quiet = even.length >= 4 && !even.at(-1).captured && !even.at(-2).captured;
  const swing = quiet ? (() => { const t = new Chess(m.after); even.forEach((x) => t.move(x.san)); return material(t, c) - material(b, c); })() : null;

  // ---- what the move does
  if (m.isKingsideCastle() || m.isQueensideCastle()) {
    out.push(pick(m.after, m.isKingsideCastle()
      ? [`${cap(my)} king leaves the centre before lines open there, and the rook comes into play on f${home}.`, `King safety first. The rook on f${home} can now support the centre or the f-file.`, `The king is safer behind its pawns, and the rooks can soon work together.`]
      : [`Castling long puts the rook on d${home} straight away, where it backs up play in the centre.`, `The king goes to the queenside, so the pawns on the other wing are free to attack.`]));
  } else if (recapture) {
    let s = `${pick(m.after, ['Takes back', 'Recaptures'])} on ${m.to}`;
    if (m.piece === 'p') {
      const towards = Math.abs(FILES.indexOf(m.to[0]) - 3.5) < Math.abs(FILES.indexOf(m.from[0]) - 3.5);
      const opened = !onFile(a, m.from[0]).some((p) => p.type === 'p' && p.color === c);
      s += towards ? ' towards the centre, as pawns usually should' : ' with the pawn';
      if (opened) s += `${towards ? ', and' : ', which also'} opens the ${m.from[0]}-file for a rook`;
    } else {
      const c4 = CENTRE.filter((q) => q !== m.to && a.attackers(q, c).includes(m.to));
      s += ` with the ${NAME[m.piece]}`;
      if (CENTRE.includes(m.to)) s += ', which now stands in the middle of the board';
      else if (c4.length && m.piece !== 'k') s += `, which now watches ${list(c4)}`;
    }
    out.push(`${s}.`);
  } else if (m.captured) {
    const defended = b.attackers(m.to, e).length > 0, v = `${NAME[m.captured]} on ${m.to}`;
    if (!defended) out.push(`Takes the ${v}, which nothing was defending.`);
    else if (swing !== null && swing >= 0.9 && pv[0].to !== m.to && !(o.loss > 60)) out.push(`Takes the ${v} and wins ${swing >= 2.5 ? 'material' : 'a pawn'}, because ${theirs ? 'you have' : `${Them} has`} no good way to win it back.`);
    else {
      const re = pv[0]?.to === m.to ? pv[0] : null;
      const dbl = re?.piece === 'p' && new Chess(re.after).board().flat().filter((p) => p && p.type === 'p' && p.color === e && p.square[0] === m.to[0]).length > 1;
      if (VAL[m.captured] >= 3 && dbl) out.push(`Trades on ${m.to} so that ${their} pawns end up doubled on the ${m.to[0]}-file.`);
      else if (m.captured === 'p' && m.piece === 'p') out.push(`Trades pawns on ${m.to}${/^[c-f][45]/.test(m.to) ? `, which opens the position and takes away part of ${their} centre` : ''}.`);
      else if (m.captured === 'p') out.push(`Takes the pawn on ${m.to}${re ? (re.piece === m.piece ? ` and offers a trade of ${NAME[m.piece]}s` : ` and lets ${theirs ? 'you' : Them} take the ${NAME[m.piece]} for it`) : (a.moves({ verbose: true }).some((x) => x.to === m.to) ? `, and taking back would cost ${theirs ? 'you' : Them} more than the pawn` : ', and nothing can take back')}.`);
      else if (VAL[m.captured] > VAL[m.piece] + 0.5) out.push(`Takes the ${v} with the ${NAME[m.piece]}, ${m.captured === 'r' && 'nb'.includes(m.piece) ? 'which wins the exchange: a rook for a minor piece' : 'a much cheaper piece'}.`);
      else if (VAL[m.captured] < VAL[m.piece] - 0.5) out.push(`Takes the ${v}${re ? ` and gives up the ${NAME[m.piece]} for it` : ''}.`);
      else out.push(m.piece === 'q' ? `Trades queens on ${m.to}.` : `Trades off the ${v}, one of ${their} active pieces.`);
    }
  } else if (danger && hits.length < 2) {
    const target = FILES && ['f7', 'f2'].find((q) => a.get(q)?.color === e && a.attackers(q, c).includes(m.to));
    const c4 = CENTRE.filter((q) => a.attackers(q, c).includes(m.to));
    out.push(`The ${NAME[m.piece]} was under attack from the ${NAME[danger.type]} on ${danger.from}, so it moves to ${m.to}${target ? `, where it eyes ${target}` : c4.length && m.piece !== 'q' ? `, where it still covers ${list(c4)}` : ''}.`);
  } else if (a.inCheck() && !hits.length) {
    out.push(pv[0] && pv[0].piece !== 'k' ? `A check. The best answer is ${label(pv[0])}.` : `A check that ${pv[0] ? `drives ${their} king` : 'has to be answered'}${pv[0]?.piece === 'k' ? (a.getCastlingRights(e).k || a.getCastlingRights(e).q ? ' and costs it the right to castle' : ' to a worse square') : ''}.`);
  }

  const dev = !out.length && (m.piece === 'n' || m.piece === 'b') && m.from[1] === home ? `Develops the ${NAME[m.piece]} and ` : '';
  if (!m.isKingsideCastle() && !m.isQueensideCastle()) {
    if (hits.length > 1) out.push(`${out.length ? 'It also attacks' : dev ? `${dev}attacks` : 'Attacks'} ${list(hits.slice(0, 2).map((p) => `the ${NAME[p.type]} on ${p.square}`))} at the same time${a.inCheck() ? ', with check' : ''}.`);
    else if (hits.length === 1 && !(recapture && hits[0].type === 'p')) out.push(hits[0].type === 'p' ? `${out.length ? 'It also attacks' : dev ? `${dev}attacks` : 'Attacks'} the pawn on ${hits[0].square}, which nothing defends.` : `${out.length ? 'It also hits' : dev ? `${dev}attacks` : 'Attacks'} the ${NAME[hits[0].type]} on ${hits[0].square}${pv[0]?.from === hits[0].square ? `, so it has to move and ${mine ? 'you gain' : `${Me} gains`} time` : !pv[0] || pv[0].to !== m.to ? `, so ${theirs ? 'you have' : `${Them} has`} to react` : ''}.`);
    else if (pin && !out.length) out.push(`${dev ? `${dev}pins` : 'Pins'} the ${NAME[pin.pinned.type]} on ${pin.pinned.square} to the ${NAME[pin.to]}, so it can no longer move freely.`);
    if (!out.length && saved.length) {
      const d = inDanger(b, saved[0].square, c);
      out.push(`${dev ? `${dev}protects` : 'Protects'} the ${NAME[saved[0].type]} on ${saved[0].square}, which the ${NAME[d.type]} on ${d.from} was attacking.`);
    }
  }
  if (o.threat && !o.threat.still && !out.some((s) => /under attack|[Pp]rotects|Takes back|Recaptures/.test(s)) && !m.captured)
    out.push(`${out.length ? 'It also stops' : 'Stops'} ${o.threat.label}, which ${theirs ? 'you were' : `${Them} was`} threatening.`);

  if (!out.length) {
    if (m.piece === 'p') {
      const contact = a.board().flat().filter((p) => p && p.color === e && p.type === 'p' && a.attackers(p.square, c).includes(m.to));
      const f = m.from[0], next = pv[1];
      const supports = next && next.piece === 'p' && !next.captured && a.attackers(next.to, c).includes(m.to);
      const bishopHome = { b: c === 'w' ? 'c1' : 'c8', g: c === 'w' ? 'f1' : 'f8', d: c === 'w' ? 'c1' : 'c8', e: c === 'w' ? 'f1' : 'f8' }[f];
      const opensBishop = bishopHome && b.get(bishopHome)?.type === 'b';
      if (contact.length) out.push(pick(m.after, [`A pawn break: it challenges the pawn on ${contact[0].square}, so ${theirs ? 'you have' : `${Them} has`} to trade, push past or protect it.`, `Hits the pawn on ${contact[0].square} with a pawn. A trade would open lines for the pieces.`]));
      else if (supports) out.push(`Prepares ${label(next)}: a pawn will stand behind it, so ${mine ? 'you keep' : `${Me} keeps`} the centre after any trade.`);
      else if (CENTRE.includes(m.to)) out.push(`Takes space in the centre${opensBishop ? ` and opens the way for the bishop on ${bishopHome}` : ` and controls ${list([-1, 1].map((d) => FILES[FILES.indexOf(f) + d]).filter(Boolean).map((x) => x + (+m.to[1] + (c === 'w' ? 1 : -1))))}`}.`);
      else if ((f === 'b' || f === 'g') && /[36]/.test(m.to[1]) && opensBishop) out.push(`Makes room for the bishop on ${f}${c === 'w' ? 2 : 7}, where it will work along the longest diagonal.`);
      else if (/[36]/.test(m.to[1]) && opensBishop) out.push(`Supports the centre with a pawn and lets the bishop on ${bishopHome} out.`);
      else if (f === 'h' || f === 'a') {
        const g = f === 'h' ? (c === 'w' ? 'g4' : 'g5') : (c === 'w' ? 'b4' : 'b5');
        const own = b.get(g)?.color === c;
        out.push(/[36]/.test(m.to[1]) ? own ? `Backs up the ${NAME[b.get(g).type]} on ${g}.` : `Takes ${g} away from ${their} pieces and gives ${my} own ${f === 'h' ? 'king some air' : 'pieces a safe square on that side'}.` : `Gains space on the ${f === 'h' ? 'kingside' : 'queenside'} and takes ${taken(m.to, c)[0]} away from ${their} pieces and pawns.`);
      } else if (f === 'f') out.push(`Uses the f-pawn to fight for the centre. The f-file may open for a rook later.`);
      else if (f === 'c') {
        const sq = c === 'w' ? (m.to === 'c4' ? 'd5' : 'd4') : (m.to === 'c5' ? 'd4' : 'd5'), p = a.get(sq);
        out.push(p?.type === 'p' && p.color === c && a.attackers(sq, c).includes(m.to) ? `Supports the pawn on ${sq}, so a trade there can be answered with another pawn.`
          : a.attackers(sq, c).includes(m.to) ? `Controls ${sq} from the side with a pawn, without blocking the centre.` : `Gains space on the queenside and limits the squares ${theirs ? 'you' : Them} can use.`);
      }
      else {
        const own = a.board().flat().find((p) => p && p.color === c && p.type === 'p' && a.attackers(p.square, c).includes(m.to));
        out.push(own ? `Supports the pawn on ${own.square} with another pawn.` : `Gains space and takes ${list(taken(m.to, c).filter((q) => !a.get(q)))} away from ${their} pieces.`.replace('takes  away from', 'moves closer to'));
      }
    } else if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === home) {
      const c4 = CENTRE.filter((q) => a.attackers(q, c).includes(m.to));
      const target = ['f7', 'f2'].find((q) => a.get(q)?.color === e && a.attackers(q, c).includes(m.to));
      const castle = !clearToCastle(b, c) && clearToCastle(a, c);
      let s = `Develops the ${NAME[m.piece]}`;
      if (target) s += ` to a diagonal aimed at ${target}, the soft spot next to the king`;
      else if (c4.length && grip(a, m.to, c, my).length) s += `, where it ${grip(a, m.to, c, my).join(' and ')}`;
      else if (m.piece === 'b' && /[bg][27]/.test(m.to)) s += ' to the long diagonal';
      else {
        const mate = pieces(a, c).filter((p) => p.square !== m.to && 'nbq'.includes(p.type) && a.attackers(p.square, c).includes(m.to)).sort((x, y) => 'nbq'.indexOf(x.type) - 'nbq'.indexOf(y.type))[0];
        const joined = ['b', 'c', 'd', 'e', 'f', 'g'].every((f) => { const p = a.get(f + home); return !p || 'rk'.includes(p.type); }) && a.get(`e${home}`)?.type !== 'k';
        if (mate) s += ` to ${m.to}, where it backs up the ${NAME[mate.type]} on ${mate.square}`;
        else {
          const at = a.board().flat().filter((p) => p && p.color === e && p.type !== 'k' && a.attackers(p.square, c).includes(m.to)).sort((x, y) => VAL[y.type] - VAL[x.type])[0];
          s += at ? ` to ${m.to}, where it puts pressure on the ${NAME[at.type]} on ${at.square}` : /[27]/.test(m.to[1]) ? ` to ${m.to}, a modest square that clears the back rank` : ` to ${m.to}`;
        }
        if (joined) s += ' and connects the rooks';
      }
      out.push(`${s}${castle ? `, and ${mine ? 'you are' : `${Me} is`} ready to castle` : ''}.`);
    } else if (m.piece === 'r') {
      const own = onFile(a, m.to[0]).some((p) => p.type === 'p' && p.color === c), opp = onFile(a, m.to[0]).some((p) => p.type === 'p' && p.color === e);
      out.push(!own && !opp ? `Takes the open ${m.to[0]}-file, the only road a rook needs.` : !own ? `The ${m.to[0]}-file is half open, so the rook presses down it straight at ${their} pawn.` : `Puts the rook behind the ${m.to[0]}-pawn, ready for the moment that file opens.`);
    } else if (m.piece === 'q') {
      const c4 = CENTRE.filter((q) => a.attackers(q, c).includes(m.to));
      const eye = a.board().flat().find((p) => p && p.color === e && p.type !== 'k' && a.attackers(p.square, c).includes(m.to));
      out.push(`The queen moves up to ${m.to}${!c4.length && eye ? `, where it looks at the ${NAME[eye.type]} on ${eye.square}` : ''}${c4.length ? `, where it supports play on ${list(c4)}` : ''} and lets the rooks connect.`.replace(/ and lets the rooks connect/, m.from[0] === 'd' && m.from[1] === home ? ' and leaves the back rank to the rooks' : ''));
    } else if (m.piece === 'n') {
      const outpost = (c === 'w' ? +m.to[1] >= 5 : +m.to[1] <= 4) && !enemyPawnCanHit(a, m.to, c);
      const n2 = pv.find((x, i) => i % 2 === 1 && x.piece === 'n' && x.from === m.to && !x.captured);
      out.push(outpost ? `The knight lands on ${m.to}, and no enemy pawn can chase it away from there.` : n2 ? `Reroutes the knight. From ${m.to} it is heading for ${n2.to}.` : `Improves the knight, which has better squares from ${m.to}${CENTRE.some((q) => a.attackers(q, c).includes(m.to)) ? ` and keeps an eye on ${list(CENTRE.filter((q) => a.attackers(q, c).includes(m.to)))}` : ''}.`);
    } else if (m.piece === 'b') {
      out.push(`Puts the bishop on a more useful diagonal${CENTRE.some((q) => a.attackers(q, c).includes(m.to)) ? `, covering ${list(CENTRE.filter((q) => a.attackers(q, c).includes(m.to)))}` : ''}.`);
    } else {
      const cas = b.getCastlingRights(c), f = FILES.indexOf(m.to[0]);
      out.push(b.inCheck() ? `Gets out of check on ${m.to}${cas.k || cas.q ? '. The price is the right to castle' : ''}.`
        : m.to[1] === home && (f < 2 || f > 5) ? `Tucks the king away on ${m.to}, so that later checks and pins do not come with gain of time.`
          : `Moves the king to ${m.to}, ${cas.k || cas.q ? 'which gives up the right to castle' : 'where it is easier to look after'}.`);
    }
  }
  if (b.inCheck() && !/check/.test(out.join())) out.unshift(m.captured && b.attackers(pieces(b, c).find((p) => p.type === 'k').square, e).includes(m.to) ? 'Answers the check by taking the piece that gives it.' : m.piece !== 'k' ? `Blocks the check on ${m.to}.` : 'Gets out of check.');

  if (o.stops && !m.captured && !a.inCheck() && !out.some((s) => s.includes(o.stops.san))) {
    // What the other side would play if this move were not made.
    const f = fen.split(' '); f[1] = e; f[3] = '-';
    const x = new Chess(f.join(' ')), t = x.move(o.stops.san), why = purpose(new Chess(t.before), t);
    if (why && !/^(bringing|to get)/.test(why)) out.push(`Without it, ${theirs ? 'you' : Them} could play ${label(t)}, ${why}.`);
  }

  // ---- the opponent's move: how good is it, and what does it threaten?
  if (o.loss >= 90 && (theirs || !o.you)) {
    const t = new Chess(m.after), r = o.punish?.[0] && uci(t, o.punish[0]);
    if (r) {
      const bad = whyBad(fen, san, { reply: o.punish, best: o.best, loss: o.loss }), why = bad ? null : purpose(a, r), text = bad && you(bad.text);
      const size = o.loss < 950 ? `worth about ${(o.loss / 100).toFixed(1)} pawns` : 'and a losing one';
      out.push(text ? `It is a mistake, ${size}. ${text}${text.includes(r.san) ? '' : ` The best answer is ${label(r)}.`}` : `It is a mistake, ${size}: ${label(r)} is strong${why ? `, ${why}` : ''}.`);
    }
  } else if (o.ownThreat && !mine && !told()) out.push(`The threat is ${o.ownThreat.label}.`);

  // ---- the plan
  if ((o.loss ?? 0) < 90 && !(theirs && o.ownThreat) && !((o.trap || o.only) && out.length > 1)) {
    const n1 = pv[1], n2 = pv[3];
    if (o.ownThreat && mine && !told()) out.push(`You now threaten ${o.ownThreat.label}.`);
    else if (o.ownThreat && n1?.to === o.ownThreat.to) { /* already said */ }
    else if (n1 && !recapture || n1 && out.length < 2) {
      const why = purpose(new Chess(n1.before), n1, a, pin?.pinned.square);
      if (why && !dull(n1) && !(n1.captured && n1.to === m.to)) out.push(pick(m.after + 'n', [`The plan is ${label(n1)}, ${why}.`, `Next comes ${label(n1)}, ${why}.`, `${mine ? 'You want' : `${Me} wants`} ${label(n1)} next, ${why}.`]));
      else if (n2) { const w2 = purpose(new Chess(n2.before), n2, a, pin?.pinned.square); if (w2 && !n2.captured && !dull(n2)) out.push(`The longer plan is ${label(n2)}, ${w2}.`); }
    }
  }
  if (theirs && o.share >= 0.3 && o.loss < 90) out.push(`${Math.round(o.share * 100)}% of players choose this.`);
  if (o.trap) {
    const t = new Chess(fen), x = t.move(o.trap.san), r = uci(t, o.trap.line[0]);
    if (r) {
      const bad = whyBad(fen, o.trap.san, { reply: o.trap.line, best: o.best, loss: o.trap.loss }), why = bad ? null : purpose(new Chess(x.after), r);
      out.push(`Avoid ${label(x)}, which ${Math.round(o.trap.share * 100)}% of players try${bad ? `. ${you(still(bad.text))}` : `. ${label(r)} is a good answer${why ? `, ${why}` : ''}, and ${theirs || !o.you ? 'the position' : 'your position'} is about ${(o.trap.loss / 100).toFixed(1)} pawns worse than after ${label(m)}.`}`);
    }
  } else if (o.only && !recapture && !b.inCheck()) {
    const x = new Chess(fen).move(o.only.san), bad = whyBad(fen, o.only.san, { reply: o.only.line, best: o.best, loss: o.only.loss });
    if (bad) out.push(`${label(x)} instead would be weaker. ${you(still(bad.text))}`);
  }
  return out.join(' ');

  /** A plan that only repeats what the note has said. */
  function dull(x) {
    const said = out.join(' ');
    return (/^O-O/.test(x.san) && /ready to castle/.test(said)) || (x.piece === 'b' && (said.includes(`bishop on ${x.to}`) || said.includes(`bishop on ${x.from} `)));
  }
  /** Speaks to the student instead of naming their colour. */
  function you(text) {
    const s = o.you && colour(o.you);
    if (!s) return text;
    return text.replace(new RegExp(`\\b${s}'s\\b`, 'g'), 'your').replace(new RegExp(`\\b${s} (is|has|gives|ends|moves)\\b`, 'g'), (_, v) => `you ${{ is: 'are', has: 'have', gives: 'give', ends: 'end', moves: 'move' }[v]}`).replace(new RegExp(`\\b${s}\\b`, 'g'), 'you').replace(/(^|\. )y/g, (x) => x.toUpperCase());
  }
}

// A move that was not played is described as a possibility.
const still = (s) => s.replace(/ was already under attack from (.+?), and this move does nothing about it: /, ' would still be under attack from $1: ');

/** Why the engine's move was better than the one played: what it wins or saves, or else the idea behind it. Starts with a verb or a full sentence. */
export function whyBetter(fen, line, { bad, prev } = {}) {
  const b = new Chess(fen), m = uci(b, line[0]);
  if (!m) return null;
  const wins = whatItWins(fen, line, bad, prev);
  if (wins) return `It ${wins}.`;
  const text = idea(fen, m.san, { prev, after: { pv: line.slice(1) } }).match(/[^ ][^]*?\.(?= [A-Z]|$)/g)?.slice(0, 2).map(asIt).join(' ') ?? '';
  return text;
}
/** "Develops the knight." reads better as "It develops the knight." after the name of a move. */
export const asIt = (s) => (/^(A check\b|A pawn break)/.test(s) ? `It is ${s[0].toLowerCase()}${s.slice(1)}` : /^([A-Z][a-z]+s|Recaptures|Takes)\b/.test(s) && !/^(Castling|This|Its|Black|White|Pawns)/.test(s) ? `It ${s[0].toLowerCase()}${s.slice(1)}` : s);
