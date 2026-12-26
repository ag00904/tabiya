import { posKey } from './chesslib.mjs';

export interface Eval {
  /** Centipawns from White's point of view; mate scores are ±(10000 - moves). */
  cp: number;
  mate: number | null;
  /** Best line in UCI notation. */
  pv: string[];
  depth: number;
}
interface Job { fen: string; depth: number; multipv: number; resolve: (r: Eval[]) => void; reject: (e: Error) => void; onInfo?: (r: Eval[]) => void; cancelled?: boolean }

/** Runs Stockfish in background workers. Jobs queue up and spread over the pool. */
export class Engine {
  private queue: Job[] = [];
  private workers: { w: Worker; job: Job | null; ready: boolean; lines: Eval[]; dead?: boolean }[] = [];
  private cache = new Map<string, Eval[]>();

  constructor(size = 1) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(`${import.meta.env.BASE_URL}engine/stockfish.js`);
      const s = { w, job: null as Job | null, ready: false, lines: [] as Eval[], dead: false };
      w.onmessage = (e) => this.onLine(s, String(e.data));
      w.onerror = () => {
        s.dead = true;
        const err = new Error('The chess engine could not start in this browser.');
        s.job?.reject(err); s.job = null;
        if (this.workers.every((x) => x.dead)) this.queue.splice(0).forEach((j) => j.reject(err));
      };
      this.workers.push(s);
      w.postMessage('uci');
    }
  }
  private onLine(s: (typeof this.workers)[number], l: string) {
    if (l.startsWith('uciok')) { s.ready = true; this.pump(); return; }
    const m = l.match(/^info depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+)(?! \w*bound).*? pv (.+)/);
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
      s.w.postMessage(`setoption name MultiPV value ${j.multipv}`);
      s.w.postMessage(`position fen ${j.fen}`);
      s.w.postMessage(`go depth ${j.depth}`);
    }
  }
  /** Positions with no legal moves return an empty list. */
  evaluate(fen: string, depth: number, multipv = 1, onInfo?: (r: Eval[]) => void): Promise<Eval[]> {
    const hit = this.cache.get(this.key({ fen, depth, multipv }));
    if (hit) { onInfo?.(hit); return Promise.resolve(hit); }
    return new Promise((resolve, reject) => { this.queue.push({ fen, depth, multipv, resolve, reject, onInfo }); this.pump(); });
  }
  /** Drops queued work and stops the current search. */
  stop() {
    this.queue.splice(0).forEach((j) => j.resolve([]));
    for (const s of this.workers) if (s.job) { s.job.cancelled = true; s.job.onInfo = undefined; s.w.postMessage('stop'); }
  }
  destroy() { this.workers.forEach((s) => s.w.terminate()); this.queue.splice(0).forEach((j) => j.reject(new Error('Stopped'))); this.workers.forEach((s) => s.job?.reject(new Error('Stopped'))); }
}

/** Winning chances for White, 0 to 100 (the curve lichess fits to real games). */
export const winPct = (cp: number) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, cp)))) - 1);

export const formatEval = (e: Eval) =>
  e.mate !== null ? `${e.mate < 0 ? '-' : ''}M${Math.abs(e.mate)}` : `${e.cp > 0 ? '+' : ''}${(e.cp / 100).toFixed(2)}`;
