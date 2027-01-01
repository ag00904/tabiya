// The site's own sounds, computed from scratch: short wooden knocks for the pieces and soft bells for everything else.
import { Chess } from 'chess.js';

/** Seconds each sound lasts. Every length is different. */
export const LENGTH = { click: 0.03, move: 0.16, capture: 0.22, castle: 0.3, wrong: 0.34, check: 0.42, promote: 0.56, done: 0.78, mate: 0.95 };

/** Which sound a move makes, from its notation. */
export const soundOf = (san) => (san.endsWith('#') ? 'mate' : san.endsWith('+') ? 'check' : san.includes('=') ? 'promote' : san.includes('x') ? 'capture' : san.startsWith('O-O') ? 'castle' : 'move');

const place = (fen) => fen.split(' ').slice(0, 2).join(' ');
/** The sound for a board that goes from one position to another: the move's own if one move leads there, else a plain one. Null if nothing moved. */
export function soundBetween(before, after, last) {
  if (place(before) === place(after)) return null;
  if (last) try {
    const c = new Chess(before), to = new Chess(after).get(last[1]);
    const m = c.move({ from: last[0], to: last[1], promotion: to && to.type !== 'p' && to.type !== 'k' ? to.type : 'q' });
    if (place(c.fen()) === place(after)) return soundOf(m.san);
  } catch { /* a step back or a jump */ }
  return 'move';
}

// [frequency, loudness, decay in seconds] of each resonance of the struck wood.
const WOOD = [[210, 0.4, 0.02], [520, 0.85, 0.013], [1040, 0.75, 0.009], [1780, 0.6, 0.006], [2900, 0.4, 0.004]];
const CLACK = [[760, 0.6, 0.011], [1560, 0.8, 0.009], [2540, 0.7, 0.006], [4100, 0.4, 0.003]];
const PARTS = {
  click: [['hit', 0, 0.16, [[1250, 0.7, 0.004], [2500, 0.4, 0.002]], 0.3]],
  move: [['hit', 0, 0.62, WOOD, 0.7], ['hit', 0.021, 0.13, WOOD, 0.2]],
  capture: [['hit', 0, 0.55, CLACK, 0.8], ['hit', 0.034, 0.62, WOOD, 0.7], ['hit', 0.07, 0.12, CLACK, 0.2]],
  castle: [['hit', 0, 0.5, WOOD, 0.7], ['hit', 0.115, 0.62, WOOD, 0.7]],
  wrong: [['tone', 0, 0.3, 294, 0.06], ['tone', 0.1, 0.34, 220, 0.075]],
  check: [['hit', 0, 0.62, WOOD, 0.7], ['tone', 0.03, 0.2, 880, 0.08], ['tone', 0.03, 0.12, 1318.5, 0.06]],
  promote: [['hit', 0, 0.55, WOOD, 0.7], ['tone', 0.05, 0.17, 659.3, 0.08], ['tone', 0.12, 0.17, 880, 0.08], ['tone', 0.19, 0.19, 1318.5, 0.1]],
  done: [['tone', 0, 0.18, 523.3, 0.12], ['tone', 0.09, 0.18, 659.3, 0.12], ['tone', 0.18, 0.22, 784, 0.17]],
  mate: [['hit', 0, 0.7, WOOD, 0.6], ['tone', 0.06, 0.2, 220, 0.24], ['tone', 0.06, 0.15, 440, 0.2], ['tone', 0.06, 0.13, 659.3, 0.18], ['tone', 0.2, 0.15, 880, 0.2]],
};

/** One sound as samples between -1 and 1. */
export function render(kind, rate) {
  const n = Math.round(LENGTH[kind] * rate), out = new Float32Array(n);
  let seed = 7;
  const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
  for (const [type, at, gain, a, b] of PARTS[kind]) {
    const from = Math.round(at * rate);
    let prev = 0;
    for (let i = from; i < n; i++) {
      const t = (i - from) / rate;
      let v = 0;
      if (type === 'hit') {
        for (const [f, g, d] of a) v += g * Math.exp(-t / d) * Math.sin(2 * Math.PI * f * t);
        // The moment of contact: a few milliseconds of bright noise.
        const x = noise(); v += b * (x - prev) * Math.exp(-t / 0.0016); prev = x;
        v *= Math.min(1, t / 0.0004) * 0.75;
      } else v = Math.min(1, t / 0.006) * Math.exp(-t / b) * (Math.sin(2 * Math.PI * a * t) + 0.22 * Math.exp(-t / 0.05) * Math.sin(4 * Math.PI * a * t));
      out[i] += gain * v;
    }
  }
  // Fade the last few milliseconds so nothing clicks at the cut, and round off peaks.
  const tail = Math.round(0.006 * rate);
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i]) * Math.min(1, (n - 1 - i) / tail);
  return out;
}
