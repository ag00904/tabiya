import { field } from './store';
import { render, type Sound } from './sounds.mjs';

let audio: AudioContext | null = null;
const ready = new Map<Sound, AudioBuffer>();
let lastPlayed = 0;

/** Plays a sound, unless the visitor turned sounds off or has not touched the page yet (browsers keep it silent until then). */
export function sound(kind: Sound, delay = 0) {
  if (!field('sound') || navigator.userActivation?.hasBeenActive === false) return;
  lastPlayed = performance.now();
  try {
    const a = (audio ??= new AudioContext({ latencyHint: 'interactive' }));
    let buffer = ready.get(kind);
    if (!buffer) {
      const data = render(kind, a.sampleRate);
      buffer = a.createBuffer(1, data.length, a.sampleRate);
      buffer.copyToChannel(data, 0);
      ready.set(kind, buffer);
    }
    const start = () => { const s = a.createBufferSource(); s.buffer = buffer; s.connect(a.destination); s.start(a.currentTime + delay); };
    if (a.state === 'running') start();
    else { const asked = performance.now(); a.resume().then(() => { if (performance.now() - asked < 400) start(); }, () => {}); }
  } catch { /* no audio available */ }
}

/** A quiet tick for buttons and links. Anything that moves a piece makes that sound instead. */
export function startClickSounds() {
  addEventListener('click', (e) => {
    const t = (e.target as Element).closest?.('button, a[href], summary, label.button, label.check');
    if (!t || t.matches(':disabled') || !field('clicks')) return;
    const at = performance.now();
    setTimeout(() => { if (lastPlayed < at) sound('click'); });
  }, true);
}
