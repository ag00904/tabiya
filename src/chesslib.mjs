// Shared by the browser app and the Node build scripts.
import { Chess } from 'chess.js';

/** Position key without the move counters. */
export const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

/** Short stable hash of a position key (cyrb53, base 36). Keeps the book index small. */
export function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export const posKey = (fen) => hash(epd(fen));

export const slug = (s) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Tokenise movetext with {comments}; a '?' suffix marks the mistake a puzzle starts from. */
export function parseLine(text) {
  const chess = new Chess();
  const moves = [], notes = {};
  let puzzleFrom = null;
  for (const m of text.matchAll(/\{([^}]*)\}|(\S+)/g)) {
    if (m[1] !== undefined) {
      if (moves.length) notes[moves.length - 1] = m[1].trim();
      continue;
    }
    let tok = m[2].replace(/^\d+\.+/, '');
    if (!tok || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok) || tok.startsWith('$')) continue;
    const bad = /\?$/.test(tok);
    tok = tok.replace(/[?!]+$/, '');
    let mv;
    try { mv = chess.move(tok); } catch { throw new Error(`Illegal move "${tok}" after ${moves.join(' ') || 'the start'}`); }
    moves.push(mv.san);
    if (bad && puzzleFrom === null) puzzleFrom = moves.length;
  }
  return { moves, notes, puzzleFrom };
}

/**
 * Reads PGN text with variations and comments (for example a lichess study export).
 * Every branch becomes one line from the starting position. Throws on illegal moves.
 */
export function parsePgn(text) {
  const out = [];
  const chunks = text.replace(/\r/g, '').split(/\n(?=\[Event )/).filter((c) => c.trim());
  chunks.forEach((chunk, n) => {
    const tag = (k) => chunk.match(new RegExp(`\\[${k} "([^"]*)"\\]`))?.[1];
    if (tag('FEN') && posKey(tag('FEN')) !== posKey(new Chess().fen())) return; // only lines from the start position
    const title = tag('ChapterName') ?? tag('Event') ?? `Chapter ${n + 1}`;
    const body = chunk.replace(/^\s*\[[^\n]*\]\s*$/gm, '').replace(/;[^\n]*/g, '').replace(/\$\d+/g, ' ');
    const notes = new Map(); // move path -> comment
    const ends = [];
    const stack = [];
    let path = [], extended = false;
    const finish = () => { if (extended && path.length) ends.push(path); extended = false; };
    for (const m of body.matchAll(/\{([^}]*)\}|([()])|([^\s(){}]+)/g)) {
      if (m[1] !== undefined) {
        const c = m[1].replace(/\[%[^\]]*\]/g, '').trim();
        if (c && path.length) notes.set(path.join(' '), c);
      } else if (m[2] === '(') { stack.push([path, extended]); path = path.slice(0, -1); extended = false; }
      else if (m[2] === ')') { finish(); if (!stack.length) throw new Error('A closing bracket has no opening bracket.'); [path, extended] = stack.pop(); }
      else {
        const tok = m[3].replace(/^\d+\.+/, '').replace(/[?!]+$/, '');
        if (!tok || /^(1-0|0-1|1\/2-1\/2|\*|\.+)$/.test(tok)) continue;
        const c = new Chess();
        path.forEach((x) => c.move(x));
        let san;
        try { san = c.move(tok).san; } catch { throw new Error(`"${tok}" is not a legal move after ${path.join(' ') || 'the start'} (${title}).`); }
        path = [...path, san]; extended = true;
      }
    }
    if (stack.length) throw new Error('A variation bracket is not closed.');
    finish();
    for (const moves of ends) {
      const lineNotes = {};
      moves.forEach((_, i) => { const c = notes.get(moves.slice(0, i + 1).join(' ')); if (c) lineNotes[i] = c; });
      out.push({ chapter: title, moves, notes: lineNotes });
    }
  });
  // Drop lines that are only the beginning of a longer one.
  const keys = out.map((l) => l.moves.join(' ') + ' ');
  return out.filter((_, i) => !keys.some((k, j) => j !== i && k.startsWith(keys[i]) && (k !== keys[i] || j < i)));
}
