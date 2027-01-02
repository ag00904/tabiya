// Drives the built site in Chrome. Run: npm run test:e2e (needs Chrome; set CHROME to its path if it is elsewhere).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { games, mockChesscom } from './fixtures.mjs';
import { century, opera } from './games.mjs';
import { Chess } from 'chess.js';
import { epd } from '../src/chesslib.mjs';
import { buildTree, movesAt, pickReply } from '../src/tree.mjs';
import { LENGTH } from '../src/sounds.mjs';

const shots = process.env.SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
const open = async (opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/404/.test(m.text()) && problems.push(`${page.url().split('#')[1]}: ${m.text()}`));
  await mockChesscom(page);
  return page;
};
const snap = async (p, n) => shots && p.screenshot({ path: `${shots}/${n}.png`, fullPage: n.endsWith('-full') });
const goto = async (p, h) => { await p.goto(`${base}#${h}`); await p.waitForSelector('h1, h2'); };
const only = process.env.ONLY && new RegExp(process.env.ONLY); // run some of the steps
const step = async (n, f) => { if (only && !only.test(n)) return; const t = Date.now(); try { await f(); console.log(`ok   ${n} (${Date.now() - t} ms)`); } catch (e) { console.log(`FAIL ${n}: ${e.message}`); process.exitCode = 1; if (shots) await main.screenshot({ path: `${shots}/fail.png` }).catch(() => {}); } };
const type = async (p, m) => { const i = p.getByLabel('Type a move'); await i.fill(m); await i.press('Enter'); };

/** Plays the student's moves of a line by typing them as they come up. */
async function playLine(p, moves, side, from = 0) {
  for (let i = from; i < moves.length; i++) {
    if ((i % 2 === 0) !== (side === 'white')) continue;
    await p.waitForFunction((n) => document.querySelectorAll('.moves button:not(:disabled)').length === n, i, { timeout: 6000 });
    await type(p, moves[i]);
  }
}
const main = await open();
const courses = JSON.parse(fs.readFileSync('public/data/courses.json')).map((c) => ({ ...c, lines: c.lines.map((l) => ({ ...l, moves: l.moves.split(' ') })) }));

await step('first visit shows the welcome page', async () => {
  await goto(main, '/'); await main.getByText('Learn the openings you actually play').waitFor(); await snap(main, '01-welcome');
});
await step('an unknown username gives a clear message', async () => {
  await main.getByLabel('chess.com username').fill('nobody-here'); await main.getByRole('button', { name: 'Review my games' }).click();
  await main.getByText('No chess.com player has that username.').waitFor();
});
await step('a username leads to a report', async () => {
  await main.getByLabel('chess.com username').fill('https://www.chess.com/member/testplayer'); await main.getByRole('button', { name: 'Review my games' }).click();
  await main.getByText('Moves that cost you most').waitFor({ timeout: 60000 });
  await main.getByText('28 games').first().waitFor({ timeout: 60000 });
  await snap(main, '02-report-full');
});
await step('the planted Fried Liver mistake is found with its count', async () => {
  const s = await main.evaluate(() => JSON.parse(localStorage.tabiya).fields.report.value);
  const l = s.leaks.find((x) => x.played === 'Nxd5' && x.path.length === 9);
  assert.ok(l, JSON.stringify(s.leaks.map((x) => [x.played, x.path.length, x.loss])));
  assert.equal(l.count, 6); assert.equal(l.seen, 6); assert.ok(['Na5', 'Nd4', 'b5'].includes(l.best), l.best);
  assert.equal(s.sides.white.games, 12);
  const london = s.openings.find((o) => o.side === 'white' && o.family.includes('London')) ?? s.openings.find((o) => o.side === 'white');
  assert.ok(Math.abs(london.score - (london.wins + london.draws / 2) / london.games) < 1e-9);
});
await step('a PGN file works when the API does not', async () => {
  const pgn = games.map((g) => g.pgn.replace('[Result "*"]', `[Result "${g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '1/2-1/2'}"]\n[WhiteElo "1200"]\n[BlackElo "1200"]\n[Link "${g.url}"]`)).join('\n');
  const p = await open(); await goto(p, '/review'); await p.getByLabel('chess.com username').fill('testplayer');
  await p.getByText('Use a PGN file instead').click(); await p.getByLabel('PGN file of your games').setInputFiles({ name: 'g.pgn', mimeType: 'text/plain', buffer: Buffer.from(pgn) });
  await p.getByText('28 games').first().waitFor({ timeout: 40000 });
  const r = await p.evaluate(() => JSON.parse(localStorage.tabiya).fields.report.value);
  assert.equal(r.leaks.find((x) => x.played === 'Nxd5').count, 6); assert.ok(Math.abs(r.sides.white.score - 8 / 12) < 1e-9);
});
await step('the course is built from the report', async () => {
  await goto(main, '/plan'); await main.getByText('Fix the moves that cost you most').waitFor(); await snap(main, '03-plan-full');
  const p = await main.evaluate(() => JSON.parse(localStorage.tabiya).fields.plan.value);
  assert.equal(p.modules[0].kind, 'leaks');
  const ids = p.modules.map((m) => m.courseId);
  assert.ok(ids.includes('open-games-black') && ids.includes('london'), ids.join());
  console.log('     modules:', p.modules.map((m) => `${m.title} [${m.lineIds.length}]`).join(' | '));
});
await step('a mistake lesson starts at the mistake', async () => {
  await main.getByRole('link', { name: 'Start', exact: true }).click(); await main.getByText(/^Your move:/).waitFor(); await snap(main, '04-leak-lesson');
});
await step('learn a line, then from memory, then it is scheduled', async () => {
  const l = courses.find((c) => c.id === 'italian').lines.find((x) => x.id.endsWith('fried-liver-attack'));
  await goto(main, `/train/italian?mode=learn&line=${encodeURIComponent(l.id)}`);
  await main.getByText('Your move: e4').waitFor(); await snap(main, '05-learn');
  for (let i = 0; i < l.moves.length; i += 2) { await main.getByText(`Your move: ${l.moves[i]}`, { exact: true }).waitFor({ timeout: 5000 }); await type(main, l.moves[i]); }
  await main.getByRole('button', { name: 'Test me' }).click();
  await type(main, 'f3'); await main.getByText(/f3 is not it/).waitFor();
  await playLine(main, l.moves, 'white');
  await main.getByText('Where this leaves you').waitFor();
  await main.getByText('One slip').waitFor(); await main.getByText(/You will see this line again/).waitFor(); await snap(main, '06-finish');
  const c = await main.evaluate((id) => JSON.parse(localStorage.tabiya).cards[id], l.id);
  assert.equal(c.reviews, 1); assert.equal(c.misses, 1); assert.ok(new Date(c.card.due) > new Date());
});
await step('a course starts with the lines that come up most', async () => {
  const c = courses.find((x) => x.id === 'scandinavian'), rank = (l) => l.r ?? l.w, top = Math.max(...c.lines.map(rank));
  let first = c.lines.find((l) => rank(l) === top);
  while (first.parent) first = c.lines.find((l) => l.id === first.parent);
  const p = await open(); await goto(p, '/train/scandinavian?mode=learn');
  await p.getByRole('heading', { name: first.name, exact: true }).waitFor(); await p.context().close();
  await goto(main, '/course/scandinavian'); await main.getByText('White avoids 2.exd5').click(); await main.getByText('12% of games').waitFor(); await snap(main, '05c-scandinavian-full');
});
await step('the next line skips what is known and explains both sides', async () => {
  const c = courses.find((x) => x.id === 'italian'), fried = c.lines.find((x) => x.id.endsWith('fried-liver-attack'));
  const same = (l) => { let i = 0; while (l.moves[i] === fried.moves[i]) i++; return i; };
  const l = c.lines.filter((x) => x !== fried && same(x) >= 10).sort((a, b) => same(b) - same(a))[0], known = same(l), first = known % 2 ? known + 1 : known;
  await goto(main, `/train/italian?mode=learn&line=${encodeURIComponent(l.id)}`);
  await main.getByText(/Moves you already know/).waitFor();
  await main.getByText(`Your move: ${l.moves[first]}`, { exact: true }).waitFor(); await snap(main, '05b-branch');
  assert.ok((await main.locator('.ask p').innerText()).length > 20);
  await type(main, l.moves[first]); await main.getByText('their move').waitFor();
  assert.equal(await main.locator('.note').count(), 2);
});
await step('a wrong move is explained and a hint costs a slip', async () => {
  const l = courses.find((c) => c.id === 'italian').lines.find((x) => x.id.endsWith('fried-liver-attack'));
  await goto(main, `/train/italian?mode=practice&line=${encodeURIComponent(l.id)}`);
  await playLine(main, l.moves.slice(0, 4), 'white');
  await main.waitForFunction(() => document.querySelectorAll('.moves button:not(:disabled)').length === 4);
  await type(main, 'Nxe5'); await main.getByText(/White gives up the knight for only a pawn, because \.\.\.Nxe5 takes back\. It leaves you about \d/).waitFor({ timeout: 25000 }); await snap(main, '05c-why');
  await type(main, 'Bc4');
  await main.waitForFunction(() => document.querySelectorAll('.moves button:not(:disabled)').length === 6);
  await main.getByRole('button', { name: 'Hint' }).click(); await main.getByRole('button', { name: 'Show move' }).click(); await main.getByText(/The move is Ng5/).waitFor();
});
await step('moves work by clicking the board', async () => {
  await goto(main, '/train/caro-kann?mode=learn'); await main.getByText('Your move: c6').waitFor();
  const b = await main.locator('cg-board').boundingBox(), q = b.width / 8;
  const sq = (f, r) => [b.x + (7 - f + 0.5) * q, b.y + (r + 0.5) * q]; // black at the bottom
  await main.mouse.click(...sq(2, 6)); await main.mouse.click(...sq(2, 5));
  await main.getByText('Your move: d5').waitFor({ timeout: 4000 });
});
await step('due lines appear in practice', async () => {
  await main.evaluate(() => { const d = JSON.parse(localStorage.tabiya); for (const c of Object.values(d.cards)) c.card.due = '2020-01-01T00:00:00Z'; localStorage.tabiya = JSON.stringify(d); });
  await main.reload(); await main.getByText('1 due').click(); await main.getByText('White to move').waitFor(); await snap(main, '07-practice');
  await goto(main, '/'); await main.getByText('1 line to review').waitFor(); await main.getByText('1 day of practice in the last 18 weeks').waitFor(); await main.getByRole('heading', { name: 'Italian Game' }).waitFor(); await snap(main, '08-home');
});
await step('openings can be searched and learned', async () => {
  await goto(main, '/openings'); await main.getByLabel('Search openings').fill('najdorf'); await main.getByText('Sicilian Defense: Najdorf Variation', { exact: true }).first().click();
  await main.getByRole('heading', { name: 'Sicilian Defense' }).waitFor(); await snap(main, '09-opening');
  await main.getByRole('button', { name: 'Play as Black' }).click(); await main.getByRole('button', { name: 'Learn this line' }).click(); await main.getByText('Your move: c5').waitFor();
});
await step('drill, time trial and puzzles start', async () => {
  await goto(main, '/train/london?mode=drill'); await main.getByText('White to move').waitFor();
  await goto(main, '/train/london?mode=trial'); await main.getByRole('button', { name: 'Start the clock' }).click(); await main.getByText('solved').waitFor(); await snap(main, '10-trial');
  await goto(main, '/puzzles'); await main.getByRole('button', { name: 'Start' }).first().click(); await main.getByText('Find the best continuation').waitFor(); await snap(main, '11-puzzle');
});
await step('best moves: any line counts, a weak move is explained, and the line is named at the end', async () => {
  const c = courses.find((x) => x.id === 'italian'), p = await open(), tree = buildTree(c.lines.map((l) => ({ ...l, weight: l.w })));
  const after = (moves) => { const x = new Chess(); moves.forEach((m) => x.move(m)); return x.fen(); };
  await goto(p, '/course/italian'); await p.getByRole('link', { name: 'Find the best moves' }).click(); await p.getByText('You are not told which line').waitFor();
  const played = () => p.locator('.moves button').allInnerTexts();
  const turn = (n) => p.waitForFunction((k) => document.querySelectorAll('.moves button').length === k && document.querySelector('.ask'), n, { timeout: 6000 });
  await p.getByText('White to move').waitFor(); await type(p, 'd4'); await p.getByText('d4 is a good move too, but it leads to another opening').waitFor({ timeout: 25000 }); // sound, but not this opening
  await p.waitForTimeout(950); await type(p, 'e4'); await turn(2); await p.getByText('your move, one of the best').waitFor();
  await type(p, 'Ba6'); await p.getByText(/Ba6 is not one of the best moves\. .*takes?.* Try once more/).waitFor({ timeout: 25000 }); await snap(p, '20-best-wrong');
  assert.doesNotMatch(await p.locator('.wrong').innerText(), /Nf3/); // the answer is not given away
  await p.waitForTimeout(950); await p.getByRole('button', { name: 'Hint' }).click(); await p.getByRole('button', { name: 'Show moves' }).click(); await p.locator('.coach .note b', { hasText: /^2\. / }).first().waitFor();
  let others = 0;
  for (let n = 2; ; n += 2) {
    const so = await played(), next = movesAt(tree, after(so)).map((m) => m.san);
    const names = c.lines.map((l) => l.name), shown = await p.locator('.coach h1').innerText(); assert.ok(!names.includes(shown), shown);
    await type(p, next.at(-1)); // not the main move, where there is a choice
    if (next.length > 1) others++;
    await p.waitForFunction((k) => document.querySelector('.finish') || (document.querySelectorAll('.moves button').length === k && document.querySelector('.ask')), n + 2, { timeout: 6000 });
    if (n === 6) await snap(p, '21-best-right');
    if (await p.locator('.finish').count()) break;
  }
  await p.getByText(/right first time/).waitFor(); await p.getByText('To look at again').waitFor(); await p.getByText('Where this leaves you').waitFor(); await snap(p, '22-best-done');
  const all = await played(); assert.ok(tree.get(epd(after(all))).ends.length); console.log('     line:', all.join(' '), '| choices:', others);
  await p.getByRole('button', { name: 'Play again' }).click(); await p.getByText('You are not told which line').waitFor();
  // Good named lines count next to the course's own, but not the ones known to be a mistake.
  await p.evaluate(() => { Math.random = () => 0; }); await p.getByRole('link', { name: 'Practice', exact: true }).click(); await p.getByRole('link', { name: 'Best moves' }).click(); await p.getByText('You are not told which line').waitFor();
  for (const [n, m] of [[0, 'e4'], [2, 'Nf3'], [4, 'Bc4']]) { await turn(n); await type(p, m); }
  await turn(6); assert.equal((await played())[5], 'Bc5'); await p.getByText(/The lines play \d good moves here/).waitFor({ timeout: 25000 });
  await type(p, 'd4'); await p.getByText('d4 is not one of the best moves. It is a mistake').waitFor({ timeout: 25000 }); await p.waitForTimeout(950);
  await type(p, 'O-O'); await turn(8); await p.getByText(/\d other good moves here/).click(); await snap(p, '23-best-choices');
  // Named openings include mistakes, which do not count as good moves.
  await goto(p, '/train/cat%3Aitalian-game%3Ablack?mode=best'); await p.getByText('Black to move').waitFor();
  await type(p, 'f6'); await p.getByText(/f6 is not one of the best moves/).waitFor({ timeout: 25000 });
  await p.context().close();
});
await step('a good move that no line goes on from is accepted, and the round carries on', async () => {
  const c = courses.find((x) => x.id === 'scandinavian'), tree = buildTree(c.lines.map((l) => ({ ...l, weight: l.w }))), left = [];
  await Promise.all([['e4 d5 exd5 Qxd5 d4 Nc6 Nf3 Bg4 c3', 'O-O-O'], ['e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5 Bd2 e6 Qe2 Bb4 O-O-O Nbd7 Nh4', 'O-O']].map(async ([line, castle], round) => {
  const p = await open(), g = new Chess(), moves = line.split(' ');
  await goto(p, '/course/scandinavian'); await p.getByRole('link', { name: 'Find the best moves' }).waitFor();
  const ready = (n) => p.waitForFunction((k) => document.querySelector('.finish') || (document.querySelectorAll('.moves button').length === k && document.querySelector('.ask')), n, { timeout: 15000 });
  for (const [i, m] of moves.entries()) {
    if (i % 2 === 0) { // make the opponent pick this reply
      const from = movesAt(tree, g.fen()), x = Array.from({ length: 1000 }, (_, k) => k / 1000).find((r) => pickReply(from, () => 0, () => r).san === m);
      assert.ok(x !== undefined, `${m} is not in the lines any more`); await p.evaluate((r) => { Math.random = () => r; }, x);
      if (!i) await p.getByRole('link', { name: 'Find the best moves' }).click(); else await type(p, moves[i - 1]);
      await ready(i + 1);
    }
    g.move(m);
  }
  assert.ok(!movesAt(tree, g.fen()).some((m) => m.san === castle));
  await type(p, castle); await p.getByText('the round goes on with the engine').waitFor({ timeout: 15000 }); await snap(p, `24-best-free-${round}`);
  for (let n = moves.length + 2; n < 40; n += 2) {
    await ready(n); if (await p.locator('.finish').count()) break;
    await p.getByRole('button', { name: 'Hint' }).click({ timeout: 15000 }); await p.getByRole('button', { name: 'Show moves' }).click();
    const b = await p.locator('.coach .note b').allInnerTexts(); await type(p, b.at(-1).replace(/^\d+\.+ /, ''));
  }
  await p.locator('.finish').waitFor(); await p.getByText('Where this leaves you').waitFor(); const end = await p.locator('.coach').innerText(); await snap(p, `25-best-free-done-${round}`); console.log('     ', end.slice(0, 220).replace(/\n+/g, ' / '));
  if (/You left the lines with/.test(end)) left.push(castle); await p.context().close();
  }));
  assert.ok(left.includes('O-O'), 'one round ends away from the lines');
});
await step('analysis: engine, book moves, saving and playing on', async () => {
  await goto(main, '/analysis?moves=e4,e5,Nf3,Nc6,Bc4,Nf6,Ng5&side=black');
  await main.getByText(/Depth 1[4-9]|Depth 2/).waitFor({ timeout: 25000 }); assert.match(await main.locator('.engine-lines li').first().innerText(), /4\.\.\. d5/); await snap(main, '12-analysis');
  await main.getByRole('button', { name: /Save line/ }).click(); await main.getByText('Saved. Open it').click(); await main.getByRole('heading', { name: 'My Black repertoire' }).waitFor();
  await goto(main, '/analysis?moves=e4&side=white'); await main.getByRole('button', { name: 'Play from here' }).click();
  await main.waitForFunction(() => document.querySelectorAll('.moves button').length === 2, null, { timeout: 15000 });
});
await step('a PGN import becomes a course', async () => {
  await goto(main, '/create'); await main.getByLabel('Course name').fill('My lines'); await main.getByLabel('PGN', { exact: true }).fill('1. e4 e5 (1... c5 2. Nf3) 2. Nf3 {Attack e5.} Nc6 3. Bb5'); await main.getByRole('button', { name: 'Create course' }).click();
  await main.getByRole('heading', { name: 'My lines' }).waitFor(); assert.equal(await main.locator('.chapters li').count(), 2);
});
const marks = (p) => p.locator('.game-moves button').evaluateAll((x) => x.map((e) => e.ariaLabel));
await step('one game is reviewed with the full-strength engine', async () => {
  await goto(main, '/'); await main.getByRole('link', { name: 'Game review' }).click(); await main.getByRole('button', { name: 'PGN or link' }).click();
  await main.getByLabel('Depth').selectOption('13'); await snap(main, '15-game-pick');
  await main.getByLabel('PGN or lichess link').fill(opera); await main.getByRole('button', { name: 'Review this game' }).click();
  await main.locator('.summary').waitFor({ timeout: 100000 }); await main.getByText('Stockfish 19, full strength').waitFor();
  const m = await marks(main); assert.equal(m.length, 33); assert.equal(m[24], 'Rxd7, Brilliant'); assert.equal(m[30], 'Qb8+, Brilliant'); console.log('     ratings:', m.join(' | ')); assert.match(m[11], /Mistake|Blunder/);
  await main.keyboard.press('ArrowRight'); await main.locator('time', { hasText: '10:00' }).waitFor();
  await main.getByRole('button', { name: 'Next key moment' }).click();
  // A mistake says what goes wrong, what was better and how the game could go on.
  await main.locator('.game-moves button').nth(11).click(); await main.locator('.verdict p', { hasText: 'was better.' }).waitFor(); await main.getByText('After the move').waitFor(); assert.match(await main.locator('.verdict p').first().innerText(), /f7|Qb3/); await snap(main, '16-game-mistake-full');
  await main.locator('.game-moves button').nth(30).click(); await main.getByText('Offers the queen on b8, and it works.').waitFor(); await main.locator('.board-badge').waitFor(); await snap(main, '16-game-review-full');
});
await step('a review survives a reload and lets you try your own moves', async () => {
  await main.reload(); await main.locator('.summary').waitFor();
  const b = await main.locator('cg-board').boundingBox(), q = b.width / 8, sq = (f, r) => [b.x + (f + 0.5) * q, b.y + (7 - r + 0.5) * q];
  await main.mouse.click(...sq(3, 1)); await main.mouse.click(...sq(3, 3)); await main.getByText('Your own line').waitFor(); await main.locator('.own-line button', { hasText: '1. d4' }).waitFor();
  await main.locator('.verdict h2', { hasText: 'Book' }).waitFor({ timeout: 40000 });
  await main.getByRole('button', { name: 'Back to the game' }).click(); await main.getByText('Ready to look through').waitFor();
  // A move that was not played is rated, explained and answered like the moves of the game: here 7. Qxf6 throws the queen away.
  await main.locator('.game-moves button').nth(11).click(); await main.evaluate(() => scrollTo(0, 0)); await main.waitForTimeout(300); // the board measures itself again after a scroll
  await main.mouse.click(...sq(5, 2)); await main.mouse.click(...sq(5, 5));
  await main.locator('.verdict h2', { hasText: '7. Qxf6 Blunder' }).waitFor({ timeout: 40000 }); await main.getByText('In the game, 7. Qb3 was played (great).').waitFor();
  assert.match(await main.locator('.verdict').innerText(), /queen/); assert.match(await main.locator('.why-lines .instead').innerText(), /7\. Qb3/); await main.locator('.board-badge.c-blunder').waitFor(); await main.waitForTimeout(400); await snap(main, '16b-own-move');
  const best = main.getByRole('button', { name: /^Best reply: / }); assert.match(await best.innerText(), /[gQ]xf6/); await best.click();
  await main.locator('.verdict h2', { hasText: /7\.\.\. [gQ]xf6 (Best|Great)/ }).waitFor({ timeout: 40000 });
  assert.equal(await main.locator('.own-line button').count(), 2); await main.keyboard.press('ArrowLeft'); await main.locator('.verdict h2', { hasText: '7. Qxf6 Blunder' }).waitFor();
  await main.keyboard.press('ArrowRight'); await main.locator('.verdict h2', { hasText: '7...' }).waitFor(); await main.getByRole('button', { name: 'Back to the game' }).click(); await main.locator('.verdict h2', { hasText: '6... Nf6' }).waitFor();
  await main.getByText('All games').click(); await main.getByText('Your reviewed games').waitFor(); assert.equal(await main.locator('.games li').count(), 1);
});
await step('a game is picked from chess.com, lichess, a link or a file', async () => {
  const p = await open(); let asked = [];
  // Answers like lichess: the game list needs a token, the latest game does not.
  await p.route('https://lichess.org/**', (r) => {
    const q = r.request(), u = new URL(q.url()), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization', 'access-control-allow-methods': '*' }; asked.push(q.url());
    const send = (body, status = 200) => r.fulfill({ status, headers: cors, body });
    if (q.method() === 'OPTIONS') return send('');
    if (u.pathname === '/oauth') return r.fulfill({ status: 302, headers: { location: `${u.searchParams.get('redirect_uri')}?code=c0de&state=${u.searchParams.get('state')}` } });
    if (u.pathname === '/api/token') return send(JSON.stringify(/code=c0de/.test(q.postData()) && /code_verifier=[\w-]{43}/.test(q.postData()) ? { access_token: 'tok', expires_in: 1000 } : {}));
    const signed = q.headers().authorization === 'Bearer tok';
    if (u.pathname === '/api/account') return send('{"username":"Someone"}', signed ? 200 : 401);
    if (u.pathname.startsWith('/api/games/user')) return send(`${opera}\n\n\n${century}\n\n\n`, signed ? 200 : 404);
    return send(century);
  });
  await goto(p, '/game'); await p.getByLabel('Engine', { exact: true }).selectOption('small'); await p.getByLabel('Depth').selectOption('13');
  await p.getByLabel('chess.com username').fill('testplayer'); await p.getByRole('button', { name: 'Show games' }).click(); await p.getByText('Games of TestPlayer').waitFor(); assert.equal(await p.locator('.games li').count(), 28); await snap(p, '17-game-list');
  await p.locator('.game-row').first().click(); await p.locator('.summary').waitFor({ timeout: 60000 }); await p.locator('.evalbar.black').waitFor();
  await p.getByRole('link', { name: 'Game review' }).click(); await p.getByRole('button', { name: 'lichess', exact: true }).click(); await p.getByLabel('lichess username').fill('someone'); await p.getByRole('button', { name: 'Show games' }).click();
  await p.getByText('Games of someone').waitFor(); const rows = () => p.getByRole('button', { name: /Byrne|Morphy/ }).count();
  assert.equal(await rows(), 1); await snap(p, '18-lichess'); await p.getByRole('button', { name: 'Connect lichess' }).click();
  await p.getByText('Connected to lichess as Someone.').waitFor(); assert.ok(!p.url().includes('code='));
  await p.getByRole('button', { name: 'Show games' }).click(); await p.waitForFunction(() => /Morphy/.test(document.body.innerText)); assert.equal(await rows(), 2);
  await p.getByRole('button', { name: 'PGN or link' }).click(); const box = p.getByLabel('PGN or lichess link'), go = p.getByRole('button', { name: 'Review this game' });
  await box.fill('https://www.chess.com/game/live/123'); await go.click(); await p.getByText('chess.com does not let other sites open a game from its link.').first().waitFor();
  await box.fill('1. e4 e5 2. Qh7'); await go.click(); await p.getByText('This is not a PGN the site can read.').waitFor();
  await box.fill('https://lichess.org/game/abcdEFGH/black#12'); await go.click(); await p.locator('.summary').waitFor({ timeout: 60000 }); assert.match(asked.at(-1), /export\/abcdEFGH\?/); assert.equal((await marks(p))[33], 'Be6, Brilliant');
  await p.getByText('All games').click(); await p.getByLabel('PGN file').setInputFiles({ name: 'two.pgn', mimeType: 'text/plain', buffer: Buffer.from(`${opera}\n\n${century}`) }); await p.getByText('Games in this file').waitFor();
});
/** A page that writes down which sounds it plays. Every sound has its own length. */
async function listen() {
  const p = await open();
  await p.addInitScript((lengths) => {
    window.heard = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { window.heard.push(Object.keys(lengths).find((k) => Math.abs(lengths[k] - this.buffer.duration) < 0.002)); return start.apply(this, a); };
  }, LENGTH);
  return p;
}
const heard = async (p, want) => { await p.waitForFunction((n) => window.heard.length >= n, want.length, { timeout: 3000 }).catch(() => {}); await p.waitForTimeout(80); assert.deepEqual(await p.evaluate(() => window.heard.splice(0)), want); };
const squares = async (p, flip = false) => { await p.locator('cg-board').waitFor(); const b = await p.locator('cg-board').boundingBox(), q = b.width / 8; return (s) => { const f = s.charCodeAt(0) - 97, r = +s[1] - 1; return [b.x + ((flip ? 7 - f : f) + 0.5) * q, b.y + ((flip ? r : 7 - r) + 0.5) * q]; }; };
await step('moves, captures, castling, checks and mate each have a sound', async () => {
  const p = await listen(); await goto(p, '/analysis'); await p.getByRole('button', { name: 'Engine on' }).click(); await heard(p, ['click']);
  const sq = await squares(p), play = async (a, b) => { await p.mouse.click(...sq(a)); await p.mouse.click(...sq(b)); };
  for (const [a, b, s] of [['e2', 'e4', 'move'], ['e7', 'e5', 'move'], ['g1', 'f3', 'move'], ['b8', 'c6', 'move'], ['f1', 'c4', 'move'], ['g8', 'f6', 'move'], ['e1', 'g1', 'castle'], ['f6', 'e4', 'capture'], ['c4', 'f7', 'check']]) { await play(a, b); await heard(p, [s]); }
  // Dragging works like clicking.
  await p.mouse.move(...sq('e8')); await p.mouse.down(); await p.mouse.move(...sq('e7'), { steps: 4 }); assert.equal(await p.locator('piece.dragging').count(), 1); await snap(p, '18-dragging'); await p.mouse.up(); await heard(p, ['move']);
  await p.getByRole('button', { name: 'Previous move' }).click(); await heard(p, ['move']);
  await goto(p, '/analysis?moves=e4,e5,Bc4,Nc6,Qh5,Nf6'); await play('h5', 'f7'); await heard(p, ['mate']);
  await p.getByRole('button', { name: 'Sounds' }).click(); await p.getByRole('button', { name: 'Previous move' }).click(); await heard(p, []);
  await p.reload(); await p.getByRole('button', { name: 'Sounds' }).click(); await heard(p, ['click']);
});
await step('a wrong move with the mouse is marked, goes back, and can be tried again', async () => {
  const p = await listen(); await goto(p, '/train/italian?mode=practice'); const sq = await squares(p), play = async (a, b) => { await p.mouse.click(...sq(a)); await p.mouse.click(...sq(b)); };
  await p.waitForTimeout(300); // the board settles
  await play('a2', 'a3'); await p.locator('.board-miss').waitFor({ state: 'attached' }); await snap(p, '19-wrong-move'); await p.getByText('a3 is not it').waitFor(); await heard(p, ['wrong']);
  await p.waitForTimeout(600); await play('e2', 'e4'); await p.waitForFunction(() => document.querySelectorAll('.moves button:not(:disabled)').length >= 2); await heard(p, ['move', 'move']);
});
const turnOf = (p) => p.waitForFunction(() => document.querySelector('.finish') || /Your move|in check/.test(document.querySelector('.ask b')?.textContent ?? ''), null, { timeout: 20000 });
await step('a whole game is played against people\'s moves, judged and reviewed', async () => {
  const p = await open(); await goto(p, '/train/scandinavian?mode=play'); await p.getByRole('button', { name: 'Easy' }).click(); await p.getByRole('button', { name: 'Start the game' }).click(); await p.locator('.ask').waitFor();
  const sq = await squares(p, true), moves = () => p.$$eval('.moves button', (b) => b.map((x) => x.textContent));
  for (let i = 0; i < 3; i++) {
    await turnOf(p); await p.waitForTimeout(260); // the board settles
    const before = await moves(), c = new Chess(); before.forEach((m) => c.move(m));
    const all = c.moves({ verbose: true }), m = all.find((x) => x.san === 'Qxd5') ?? all.find((x) => x.san === 'Nf6') ?? all.find((x) => x.san === 'a6') ?? all[0];
    await p.mouse.click(...sq(m.from)); await p.mouse.click(...sq(m.to));
    await p.waitForFunction((n) => document.querySelectorAll('.moves button').length > n, before.length);
  }
  await turnOf(p); await type(p, 'Ke9'); await p.getByText('"Ke9" is not a legal move here').waitFor(); await snap(p, '20-play');
  const n = (await moves()).length; await p.getByRole('button', { name: 'Take back' }).click(); await turnOf(p); assert.equal((await moves()).length, n - 2);
  await p.reload(); await p.getByRole('button', { name: 'Go on with your last game' }).click(); assert.equal((await moves()).length, n - 2);
  await p.getByRole('button', { name: 'Stop and get the verdict' }).click(); await p.getByText(/After \d+ moves you were/).waitFor({ timeout: 20000 }); await snap(p, '21-play-verdict');
  await p.evaluate(() => { localStorage['tabiya-game-prefs'] = JSON.stringify({ full: false, depth: 13 }); });
  await p.getByRole('button', { name: 'Review this game' }).click(); await p.locator('.summary').waitFor({ timeout: 60000 }); assert.ok(await p.getByText('Easy opponent against You').count());
});
await step('a finished game counts in the record', async () => {
  const p = await open(); await goto(p, '/');
  await p.evaluate(() => { localStorage['tabiya-play'] = JSON.stringify({ course: 'italian', level: 'easy', helped: false, over: false, path: 'e4 e5 Nf3 Nc6 Bc4 Nd4 c3 Nxf3+ Qxf3 d6'.split(' ') }); });
  await goto(p, '/train/italian?mode=play'); await p.getByRole('button', { name: 'Go on with your last game' }).click(); await p.locator('.ask').waitFor(); await p.waitForTimeout(300);
  const sq = await squares(p); await p.mouse.click(...sq('f3')); await p.mouse.click(...sq('f7'));
  await p.getByText('You won by checkmate').waitFor(); await p.getByRole('button', { name: 'Change opponent' }).click(); await p.getByText('won', { exact: true }).waitFor();
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.tabiya).trials['play/italian/win']), 1);
});
await step('a position missed in practice becomes a trouble spot until it is found twice', async () => {
  const p = await open(), l = courses.find((c) => c.id === 'italian').lines.find((x) => x.id.endsWith('fried-liver-attack'));
  await goto(p, `/train/italian?mode=practice&line=${encodeURIComponent(l.id)}`); await playLine(p, l.moves.slice(0, 4), 'white');
  await p.waitForFunction(() => document.querySelectorAll('.moves button:not(:disabled)').length === 4);
  // Another good move is no slip, a bad one is.
  await type(p, 'Bb5'); await p.getByText(/Bb5 is a good move too|is also in this course/).waitFor({ timeout: 20000 });
  assert.equal(await p.evaluate(() => Object.keys(JSON.parse(localStorage.tabiya ?? '{}').spots ?? {}).length), 0);
  await type(p, 'Nxe5'); await p.waitForFunction(() => Object.keys(JSON.parse(localStorage.tabiya ?? '{}').spots ?? {}).length === 1, null, { timeout: 20000 });
  await goto(p, '/trouble'); await p.getByText('1 position to fix').waitFor(); await p.getByText('What you get wrong').click(); await snap(p, '22-trouble');
  for (const wrong of [true, false, false]) {
    await p.getByRole('button', { name: 'Start' }).click();
    if (wrong) { await type(p, 'Nxe5'); await p.getByText(/Nxe5 is not it/).waitFor({ timeout: 20000 }); }
    await type(p, 'Bc4'); await p.getByText(wrong ? 'The move is Bc4' : 'Right, Bc4').waitFor(); await snap(p, '23-trouble-answer');
    await p.getByRole('button', { name: 'Finish' }).click(); await p.getByRole('button', { name: 'Back to trouble spots' }).click();
  }
  await p.getByText('No trouble spots').waitFor();
});
await step('a pawn that reaches the end can become any piece', async () => {
  const p = await open(); await goto(p, '/analysis?moves=h4,g5,hxg5,h6,gxh6,Nc6,h7,Rb8'); const sq = await squares(p); await p.waitForTimeout(300);
  const play = async () => { await p.mouse.click(...sq('h7')); await p.mouse.click(...sq('g8')); };
  await play();
  await p.getByRole('button', { name: 'knight' }).waitFor(); await snap(p, '24-promote'); await p.keyboard.press('Escape'); assert.equal(await p.locator('.promote').count(), 0);
  await p.waitForTimeout(300); await play(); await p.getByRole('button', { name: 'knight' }).click(); await p.getByText('hxg8=N').waitFor();
});
await step('the site opens without a connection after the first visit', async () => {
  // Its own server, which is then shut down, and a page without mocked requests, because mocking makes reloads skip the service worker.
  const own = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' }), home = own.resolvedUrls.local[0], p = await (await browser.newContext()).newPage(); p.setDefaultTimeout(8000); await p.goto(home);
  await p.waitForFunction(() => !!navigator.serviceWorker.controller);
  await p.waitForFunction(async () => { const k = (await (await caches.open('tabiya-site')).keys()).map((r) => r.url); return k.includes(`${location.origin}/`) && ['.js', '.css', '.woff2', 'courses.json', 'openings.json', 'book.json', 'stockfish.wasm'].every((x) => k.some((u) => u.endsWith(x) && (x[0] !== '.' || u.includes('/assets/')))); });
  own.httpServer.closeAllConnections(); await own.close(); await p.reload(); await p.getByText('Learn the openings you actually play').waitFor();
  await p.goto(`${home}#/train/italian?mode=practice`); await p.getByText('White to move').waitFor(); await p.context().close();
});
await step('phones have the main pages at the bottom and the question in view', async () => {
  const p = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }); await goto(p, '/train/italian?mode=learn');
  await p.getByText('Your move: e4').waitFor(); const b = await p.locator('.ask').boundingBox(), n = await p.locator('.phone-nav').boundingBox(); assert.ok(b.y + b.height <= n.y, `the question ends at ${b.y + b.height}, the bar starts at ${n.y}`);
  await p.getByRole('button', { name: 'More' }).click(); await p.locator('.sheet').getByText('Openings', { exact: true }).click(); await p.getByRole('heading', { name: 'All openings' }).waitFor(); assert.equal(await p.locator('.sheet').count(), 0);
});
await step('courses page renders', async () => { await goto(main, '/courses'); await main.getByLabel('Search courses').fill('gambit'); await main.getByRole('heading', { name: 'Danish Gambit' }).waitFor(); assert.equal(await main.getByRole('heading', { name: 'London System' }).count(), 0); await main.getByLabel('Search courses').fill(''); await snap(main, '13-courses'); await goto(main, '/course/najdorf'); await snap(main, '14-course');
  const [file] = await Promise.all([main.waitForEvent('download'), main.getByRole('button', { name: 'Save as PGN' }).click()]); assert.equal(file.suggestedFilename(), 'Sicilian Najdorf.pgn'); assert.ok(fs.readFileSync(await file.path(), 'utf8').includes('5... a6 {')); });
await step('phone layout has no sideways scroll', async () => {
  const p = await open({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
  await p.goto(base); await p.evaluate((d) => { localStorage.tabiya = d; }, await main.evaluate(() => localStorage.tabiya));
  const saved = await main.evaluate(() => localStorage['tabiya-games']), reviewed = JSON.parse(saved)[0].info.id;
  await p.evaluate((d) => { localStorage['tabiya-games'] = d; }, saved);
  for (const [i, h] of ['/', '/plan', '/review', '/game', `/game?id=${reviewed}`, '/courses', '/openings', '/opening/sicilian-defense', '/train/italian', '/train/italian?mode=best', '/analysis', '/settings', '/create', '/puzzles', '/train/italian?mode=play', '/trouble'].entries()) {
    await goto(p, h); await p.reload(); await p.waitForSelector('h1'); await snap(p, `m${String(i).padStart(2, '0')}`);
    const w = await p.evaluate(() => document.documentElement.scrollWidth); assert.ok(w <= 391, `${h} is ${w}px wide`);
  }
});
await step('no page errors', async () => assert.deepEqual(problems, []));
await browser.close(); await server.close();
process.exit();
