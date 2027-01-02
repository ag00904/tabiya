// Chooses the opponent's moves in a practice game. Pure functions, so the unit tests can run them in Node.

/** One item, picked with the given weights. */
export function choose(items, weights, random = Math.random) {
  let r = random() * weights.reduce((a, b) => a + b, 0);
  return items[weights.findIndex((w) => (r -= w) < 0)] ?? items[0];
}

/** How the engine plays: how far it looks, how many moves it considers, and the loss in centipawns it finds hard to notice. */
export const LEVELS = {
  easy: { name: 'Easy', depth: 5, lines: 14, blind: 110 },
  medium: { name: 'Medium', depth: 8, lines: 8, blind: 40 },
  hard: { name: 'Hard', depth: 13, lines: 4, blind: 10 },
};

/** A reply people really play here, in proportion to how often. Null when too few games reached the position. */
export function humanReply(counts, random = Math.random) {
  const all = Object.entries(counts ?? {}), n = all.reduce((t, [, c]) => t + c, 0);
  if (n < 8) return null;
  const [san, c] = choose(all, all.map(([, x]) => x), random);
  return { san, share: c / n };
}

/** An engine move that is sometimes not the best. `lines` are scored for White, `me` is 1 for White and -1 for Black. */
export function fallible(lines, me, level, random = Math.random) {
  const all = lines.filter((l) => l?.pv.length), cp = (l) => Math.max(-1500, Math.min(1500, l.cp)) * me;
  if (!all.length) return null;
  const best = Math.max(...all.map(cp));
  return choose(all, all.map((l) => Math.exp((cp(l) - best) / LEVELS[level].blind)), random).pv[0];
}

/** How far White is ahead in material, in pawns. */
export function materialLead(fen) {
  const worth = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  return [...fen.split(' ')[0]].reduce((t, ch) => t + (worth[ch.toLowerCase()] ?? 0) * (ch === ch.toLowerCase() ? -1 : 1), 0);
}

/** PGN of a game from the starting position, for the game review. */
export function gamePgn(moves, { white, black, result, date, event }) {
  const text = moves.map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(' ');
  return `[Event "${event.replace(/["\\]/g, '')}"]\n[Site "Tabiya"]\n[Date "${date.replace(/-/g, '.')}"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n${text} ${result}`;
}

/** A course as PGN, one game for each line, with the notes as comments. */
export function coursePgn(course) {
  const clean = (t) => t.replace(/["\\]/g, ''), note = (t) => t.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  return course.lines.map((l) => {
    const text = l.moves.map((m, i) => {
      const number = i % 2 === 0 ? `${i / 2 + 1}. ` : l.notes[i - 1] ? `${(i + 1) / 2}... ` : '', end = i === l.moves.length - 1 && l.end ? ` ${l.end}` : '';
      const said = note(`${l.notes[i] ?? ''}${end}`);
      return `${number}${m}${said ? ` {${said}}` : ''}`;
    }).join(' ');
    return `[Event "${clean(course.name)}: ${clean(l.name)}"]\n[Site "Tabiya"]\n[White "${clean(l.chapter)}"]\n[Black "${clean(l.name)}"]\n[Result "*"]\n\n${text} *\n`;
  }).join('\n');
}
