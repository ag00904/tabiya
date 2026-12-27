// How often each move is played, from a sample of public games (one per line: rating, result, moves).
import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { posKey } from '../../src/chesslib.mjs';

/** Writes { position: { san: count } } for positions seen at least `min` times. */
export async function buildPopular(gamesFile, outFile, min = 4, threads = 4) {
  const all = fs.readFileSync(gamesFile, 'utf8').trim().split('\n').sort((a, b) => (a.split(' ').slice(2).join(' ') < b.split(' ').slice(2).join(' ') ? -1 : 1));
  const size = Math.ceil(all.length / threads);
  const parts = await Promise.all(Array.from({ length: threads }, (_, i) => new Promise((res, rej) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: all.slice(i * size, (i + 1) * size) });
    w.on('message', res); w.on('error', rej);
  })));
  const total = new Map();
  for (const p of parts) for (const [k, mv] of p) { const t = total.get(k) ?? {}; for (const s in mv) t[s] = (t[s] ?? 0) + mv[s]; total.set(k, t); }
  const out = {};
  let n = 0;
  for (const [k, mv] of total) { const c = Object.values(mv).reduce((a, b) => a + b, 0); if (c >= min) { out[k] = mv; n++; } }
  fs.writeFileSync(outFile, JSON.stringify(out));
  return { games: all.length, positions: n };
}
if (!isMainThread) {
  // Games are sorted, so consecutive ones share a prefix that needs no replay.
  const map = new Map(), c = new Chess();
  let stack = [], keys = [posKey(c.fen())];
  for (const l of workerData) {
    const mv = l.split(' ').slice(2);
    let i = 0;
    while (i < stack.length && i < mv.length && stack[i] === mv[i]) i++;
    while (stack.length > i) { c.undo(); stack.pop(); keys.pop(); }
    for (let j = 0; j < mv.length; j++) {
      const k = keys[j];
      if (j >= stack.length) { try { c.move(mv[j]); } catch { break; } stack.push(mv[j]); keys.push(posKey(c.fen())); }
      const t = map.get(k) ?? {}; t[mv[j]] = (t[mv[j]] ?? 0) + 1; map.set(k, t);
    }
  }
  parentPort.postMessage([...map].filter(([, t]) => Object.keys(t).length > 1 || Object.values(t)[0] > 1));
}
export const loadPopular = (file) => {
  const db = JSON.parse(fs.readFileSync(file, 'utf8'));
  return (key) => {
    const m = db[key] ?? {}, n = Object.values(m).reduce((a, b) => a + b, 0);
    return { n, moves: Object.entries(m).map(([san, c]) => ({ san, n: c, share: c / n })).sort((a, b) => b.n - a.n) };
  };
};
