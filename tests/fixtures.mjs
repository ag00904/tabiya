// A made-up chess.com player in the public API's format, with known habits:
// as Black falls into 5...Nxd5 (Fried Liver) six times, as White plays the London.
import fs from 'node:fs';
import { Chess } from 'chess.js';
const courses = JSON.parse(fs.readFileSync('public/data/courses.json'));
const line = (id) => courses.flatMap((c) => c.lines).find((l) => l.id === id).moves;
const plan = [
  ...Array(6).fill(['black', line('italian/fried-liver-attack'), 'lose']),
  ...Array(5).fill(['black', line('open-games-black/italian-with-d3'), 'win']),
  ...Array(8).fill(['white', line('london/main-line-with-c5-and-e6'), 'win']),
  ...Array(4).fill(['white', line('london/against-the-king-s-indian-setup'), 'lose']),
  ...Array(5).fill(['black', line('queens-gambit/exchange-carlsbad-plan'), 'draw']),
];
export const games = plan.map(([side, moves, res], i) => {
  const c = new Chess();
  moves.forEach((m) => c.move(m));
  const tags = `[Event "Live Chess"]\n[Site "Chess.com"]\n[Date "2026.12.0${1 + (i % 9)}"]\n[White "${side === 'white' ? 'TestPlayer' : 'Opp'}"]\n[Black "${side === 'black' ? 'TestPlayer' : 'Opp'}"]\n[Result "*"]\n[TimeControl "600"]\n\n`;
  const hist = moves.map((m, p) => `${p % 2 ? `${(p + 1) / 2}...` : `${p / 2 + 1}.`} ${m} {[%clk 0:09:5${p % 10}]}`).join(' ');
  const me = { username: 'TestPlayer', rating: 1200, result: { win: 'win', lose: 'resigned', draw: 'agreed' }[res] };
  const opp = { username: 'Opp', rating: 1200, result: { win: 'checkmated', lose: 'win', draw: 'agreed' }[res] };
  return { url: `https://www.chess.com/game/live/${1000 + i}`, pgn: `${tags}${hist} *\n`, rules: 'chess', rated: true, time_class: 'rapid', time_control: '600', end_time: 1796000000 + i * 3600, fen: c.fen(), white: side === 'white' ? me : opp, black: side === 'black' ? me : opp };
});
const J = (o) => ({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(o) });
export async function mockChesscom(page) {
  await page.route('https://api.chess.com/**', (r) => {
    const u = new URL(r.request().url()).pathname;
    if (u === '/pub/player/testplayer') return r.fulfill(J({ username: 'testplayer', url: 'https://www.chess.com/member/TestPlayer' }));
    if (u.endsWith('/games/archives')) return r.fulfill(J({ archives: ['https://api.chess.com/pub/player/testplayer/games/2026/11', 'https://api.chess.com/pub/player/testplayer/games/2026/12'] }));
    if (u.endsWith('/2026/12')) return r.fulfill(J({ games: [...games, { ...games[0], rules: 'chess960', url: 'x' }] }));
    if (u.endsWith('/2026/11')) return r.fulfill(J({ games: [] }));
    return r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
}
