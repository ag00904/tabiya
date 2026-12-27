// Drives the built site in Chrome. Run: npm run test:e2e (needs Chrome; set CHROME to its path if it is elsewhere).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { games, mockChesscom } from './fixtures.mjs';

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
const step = async (n, f) => { const t = Date.now(); try { await f(); console.log(`ok   ${n} (${Date.now() - t} ms)`); } catch (e) { console.log(`FAIL ${n}: ${e.message}`); process.exitCode = 1; if (shots) await main.screenshot({ path: `${shots}/fail.png` }).catch(() => {}); } };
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
  await type(main, 'd4'); await main.getByText(/d4 is not it/).waitFor();
  await playLine(main, l.moves, 'white');
  await main.getByText('One slip').waitFor(); await main.getByText(/You will see this line again/).waitFor(); await snap(main, '06-finish');
  const c = await main.evaluate((id) => JSON.parse(localStorage.tabiya).cards[id], l.id);
  assert.equal(c.reviews, 1); assert.equal(c.misses, 1); assert.ok(new Date(c.card.due) > new Date());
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
  await type(main, 'Nxe5'); await main.getByText(/Nxe5 runs into 3\.\.\. Nxe5, which takes the knight on e5/).waitFor({ timeout: 25000 }); await snap(main, '05c-why');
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
  await goto(main, '/'); await main.getByText('1 line to review').waitFor(); await snap(main, '08-home');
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
await step('courses page renders', async () => { await goto(main, '/courses'); await snap(main, '13-courses'); await goto(main, '/course/najdorf'); await snap(main, '14-course'); });
await step('phone layout has no sideways scroll', async () => {
  const p = await open({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
  await p.goto(base); await p.evaluate((d) => { localStorage.tabiya = d; }, await main.evaluate(() => localStorage.tabiya));
  for (const [i, h] of ['/', '/plan', '/review', '/courses', '/openings', '/opening/sicilian-defense', '/train/italian', '/analysis', '/settings', '/create', '/puzzles'].entries()) {
    await goto(p, h); await p.reload(); await p.waitForSelector('h1'); await snap(p, `m${String(i).padStart(2, '0')}`);
    const w = await p.evaluate(() => document.documentElement.scrollWidth); assert.ok(w <= 391, `${h} is ${w}px wide`);
  }
});
await step('no page errors', async () => assert.deepEqual(problems, []));
await browser.close(); await server.close();
process.exit();
