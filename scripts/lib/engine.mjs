// Native Stockfish over UCI with a cache on disk. Scores are centipawns for the side to move.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { posKey } from '../../src/chesslib.mjs';

export function createEngine(cacheFile, bin = process.env.STOCKFISH ?? '/usr/games/stockfish') {
  const cache = new Map();
  if (fs.existsSync(cacheFile)) for (const l of fs.readFileSync(cacheFile, 'utf8').split('\n')) { if (l) { try { const [k, v] = JSON.parse(l); cache.set(k, v); } catch { /* half-written last line */ } } }
  const log = fs.createWriteStream(cacheFile, { flags: 'a' });
  const p = spawn(bin);
  let buf = '', lines = [], resolve = null, queue = Promise.resolve(), searches = 0;
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1);
      const m = l.match(/ multipv (\d+) score (cp|mate) (-?\d+) (?!lower|upper).* pv (.+)/);
      if (m) lines[+m[1] - 1] = { cp: m[2] === 'cp' ? +m[3] : +m[3] > 0 ? 10000 - +m[3] : -10000 - +m[3], pv: m[4].trim().split(' ').slice(0, 8) };
      if (l.startsWith('bestmove')) { const r = lines.filter(Boolean); lines = []; resolve(r); }
    }
  });
  p.stdin.write('uci\nsetoption name Hash value 128\nucinewgame\n');
  return {
    evaluate(fen, nodes, multipv = 1) {
      const key = `${posKey(fen)}|${nodes}|${multipv}`;
      if (cache.has(key)) return Promise.resolve(cache.get(key));
      queue = queue.then(() => new Promise((r) => {
        if (cache.has(key)) return r();
        searches++;
        resolve = (v) => { cache.set(key, v); log.write(JSON.stringify([key, v]) + '\n'); r(); };
        p.stdin.write(`setoption name MultiPV value ${multipv}\nposition fen ${fen}\ngo nodes ${nodes}\n`);
      }));
      return queue.then(() => cache.get(key));
    },
    get searches() { return searches; },
    close() { p.kill(); log.end(); },
  };
}
