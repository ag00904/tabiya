import { posKey } from './chesslib.mjs';

export { winPct } from './rate.mjs';

export interface Eval {
  /** Centipawns from White's point of view; mate scores are ±(10000 - moves). */
  cp: number;
  mate: number | null;
  /** Best line in UCI notation. */
  pv: string[];
  depth: number;
}
interface Job { fen: string; depth: number; multipv: number; nodes?: number; resolve: (r: Eval[]) => void; reject: (e: Error) => void; onInfo?: (r: Eval[]) => void; cancelled?: boolean }

/** Runs Stockfish in background workers. Jobs queue up and spread over the pool. */
export class Engine {
  private queue: Job[] = [];
  private workers: { w: Worker; job: Job | null; ready: boolean; lines: Eval[]; dead?: boolean }[] = [];
  private cache = new Map<string, Eval[]>();

  /** Pass the address from loadFullEngine to run the full-strength engine instead of the small one. */
  constructor(size = 1, fullWasm?: string) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(`${import.meta.env.BASE_URL}engine/${fullWasm ? `stockfish-full.js#${encodeURIComponent(fullWasm)}` : 'stockfish.js'}`);
      const s = { w, job: null as Job | null, ready: false, lines: [] as Eval[], dead: false };
      w.onmessage = (e) => this.onLine(s, String(e.data));
      const fail = () => {
        if (s.dead) return;
        s.dead = true;
        const err = new Error('The chess engine could not start in this browser.');
        s.job?.reject(err); s.job = null;
        if (this.workers.every((x) => x.dead)) this.queue.splice(0).forEach((j) => j.reject(err));
      };
      w.onerror = fail;
      // Running out of memory while starting does not raise an error event, it only leaves the engine silent.
      if (fullWasm) setTimeout(() => { if (!s.ready) fail(); }, 45000);
      this.workers.push(s);
      w.postMessage('uci');
    }
  }
  private onLine(s: (typeof this.workers)[number], l: string) {
    if (l.startsWith('uciok')) { s.ready = true; this.pump(); return; }
    const m = l.match(/^info depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+)\b(?! \w*bound).*? pv (.+)/);
    if (m && s.job) {
      const sign = s.job.fen.split(' ')[1] === 'w' ? 1 : -1, v = +m[4];
      const mate = m[3] === 'mate' ? v * sign : null;
      const cp = m[3] === 'cp' ? v * sign : (v > 0 ? 10000 - v : -10000 - v) * sign;
      s.lines[+m[2] - 1] = { cp, mate, pv: m[5].trim().split(' '), depth: +m[1] };
      if (+m[2] === s.job.multipv) s.job.onInfo?.([...s.lines]);
    }
    if (l.startsWith('bestmove') && s.job) {
      const j = s.job, r = s.lines.filter(Boolean);
      s.job = null;
      if (!j.cancelled) this.cache.set(this.key(j), r);
      j.resolve(r);
      this.pump();
    }
  }
  private key = (j: { fen: string; depth: number; multipv: number }) => `${posKey(j.fen)}|${j.depth}|${j.multipv}`;
  private pump() {
    for (const s of this.workers) {
      if (!s.ready || s.job || s.dead) continue;
      const j = this.queue.shift();
      if (!j) return;
      s.job = j; s.lines = [];
      // Limited searches start from an empty memory, so a game gets the same verdict on every computer.
      if (j.nodes) s.w.postMessage('ucinewgame');
      s.w.postMessage(`setoption name MultiPV value ${j.multipv}`);
      s.w.postMessage(`position fen ${j.fen}`);
      s.w.postMessage(`go depth ${j.depth}${j.nodes ? ` nodes ${j.nodes}` : ''}`);
    }
  }
  /** Positions with no legal moves return an empty list. A node limit keeps a rare tangled position from holding up the rest. */
  evaluate(fen: string, depth: number, multipv = 1, onInfo?: (r: Eval[]) => void, nodes?: number): Promise<Eval[]> {
    const hit = this.cache.get(this.key({ fen, depth, multipv }));
    if (hit) { onInfo?.(hit); return Promise.resolve(hit); }
    return new Promise((resolve, reject) => { this.queue.push({ fen, depth, multipv, nodes, resolve, reject, onInfo }); this.pump(); });
  }
  /** Drops queued work and stops the current search. */
  stop() {
    this.queue.splice(0).forEach((j) => j.resolve([]));
    for (const s of this.workers) if (s.job) { s.job.cancelled = true; s.job.onInfo = undefined; s.w.postMessage('stop'); }
  }
  destroy() { this.workers.forEach((s) => s.w.terminate()); this.queue.splice(0).forEach((j) => j.reject(new Error('Stopped'))); this.workers.forEach((s) => s.job?.reject(new Error('Stopped'))); }
}

export const formatEval = (e: Eval) =>
  e.mate !== null ? `${e.mate < 0 ? '-' : ''}M${Math.abs(e.mate)}` : `${e.cp > 0 ? '+' : ''}${(e.cp / 100).toFixed(2)}`;

const FULL = `${import.meta.env.BASE_URL}engine/stockfish-full.wasm`;
let full: Promise<string> | null = null;
/** Downloads the full-strength Stockfish once (95 MB), keeps it in the browser and returns an address the workers share. */
export function loadFullEngine(onProgress?: (loaded: number, total: number) => void): Promise<string> {
  full ??= (async () => {
    const store = await globalThis.caches?.open('tabiya-engine-19').catch(() => undefined);
    let blob = await (await store?.match(FULL))?.blob();
    if (!blob) {
      const r = await fetch(FULL);
      if (!r.ok || !r.body) throw new Error('The full-strength engine did not download.');
      const total = 99169054, parts: BlobPart[] = [];
      let loaded = 0;
      for (const reader = r.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); loaded += value.length; onProgress?.(Math.min(loaded, total), total);
      }
      blob = new Blob(parts, { type: 'application/wasm' });
      await store?.put(FULL, new Response(blob)).catch(() => {}); // no room: it is downloaded again next time
    }
    return URL.createObjectURL(blob.type === 'application/wasm' ? blob : new Blob([blob], { type: 'application/wasm' }));
  })();
  full.catch(() => { full = null; });
  return full;
}
