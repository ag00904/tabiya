// Sign-in and sync against the Firebase emulators. Run: npm run test:sync
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { mockChesscom } from './fixtures.mjs';
const server = await preview({ build: { outDir: 'dist-sync' }, preview: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const device = async (who) => {
  const p = await (await browser.newContext()).newPage();
  p.setDefaultTimeout(10000);
  p.on('console', (m) => m.type() === 'error' && console.log('    console:', m.text().slice(0, 200)));
  await mockChesscom(p);
  await p.goto(base);
  await p.evaluate((w) => localStorage.setItem('test-google-id', JSON.stringify({ sub: w, email: `${w}@example.com`, name: `${w} Tester`, email_verified: true })), who);
  return p;
};
const signIn = async (p) => { await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.getByLabel('Account').waitFor(); };
const saved = (p) => p.waitForFunction(() => document.querySelector('.account')?.textContent.includes('Progress saved'));
const local = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('tabiya') ?? '{"cards":{}}'));
const step = async (n, f) => { try { await f(); console.log('ok  ', n); } catch (e) { console.log('FAIL', n, e.message); process.exitCode = 1; } };

const a = await device('ana'), b = await device('ana'), c = await device('ben');
await step('sign in, link chess.com once', async () => {
  await signIn(a); await a.getByText('Hello ana').waitFor();
  await a.goto(`${base}#/settings`); await a.getByLabel('chess.com username').fill('testplayer'); await a.getByRole('button', { name: 'Link account' }).click();
  await a.getByText('Linked to TestPlayer.', { exact: true }).waitFor(); await a.waitForTimeout(2500); await saved(a);
});
await step('the link is there on a second device', async () => {
  await signIn(b); await b.waitForFunction(() => JSON.parse(localStorage.getItem('tabiya') ?? '{}').fields?.chesscom?.value?.username === 'TestPlayer');
});
await step('work done on both devices at once is combined', async () => {
  const add = (p, id) => p.evaluate((x) => { const d = JSON.parse(localStorage.tabiya); d.cards[x] = { card: { due: '2030-01-01T00:00:00Z' }, last: Date.now(), reviews: 1, misses: 0 }; localStorage.tabiya = JSON.stringify(d); }, id);
  await add(a, 'italian/evans-accepted'); await add(b, 'london/main-line-with-c5-and-e6');
  await Promise.all([a.reload(), b.reload()]); await saved(a); await saved(b);
  await a.reload(); await saved(a);
  assert.deepEqual(Object.keys((await local(a)).cards).sort(), ['italian/evans-accepted', 'london/main-line-with-c5-and-e6']);
});
await step('signing out clears the browser, another person starts empty', async () => {
  await a.getByLabel('Account').click(); await a.getByRole('button', { name: 'Sign out' }).click(); await a.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
  assert.deepEqual((await local(a)).cards, {});
  await signIn(c); await saved(c); assert.deepEqual((await local(c)).cards, {});
});
await step('rules: nobody can read or write another account', async () => {
  const R = 'http://127.0.0.1:8080/v1/projects/demo-tabiya/databases/(default)/documents/users';
  const token = async (sub) => (await (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ postBody: `id_token=${encodeURIComponent(JSON.stringify({ sub, email: `${sub}@example.com`, email_verified: true }))}&providerId=google.com`, requestUri: 'http://localhost', returnSecureToken: true }) })).json());
  const ana = await token('ana'), ben = await token('ben');
  const get = (t) => fetch(`${R}/${ana.localId}`, { headers: t ? { authorization: `Bearer ${t}` } : {} }).then((r) => r.status);
  assert.equal(await get(ana.idToken), 200); assert.equal(await get(ben.idToken), 403); assert.equal(await get(null), 403);
  const w = await fetch(`${R}/${ana.localId}`, { method: 'PATCH', headers: { authorization: `Bearer ${ben.idToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ fields: { json: { stringValue: '{}' } } }) });
  assert.equal(w.status, 403);
});
await browser.close(); await server.close(); process.exit();
