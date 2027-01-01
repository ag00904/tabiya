// Reads the hand-written course files in content/.
import fs from 'node:fs';
import { parseLine, slug } from '../../src/chesslib.mjs';

export function readCourses(files = ['content/white.txt', 'content/black.txt']) {
  const courses = [], errors = [];
  for (const file of files) {
    let c, chapter, name;
    fs.readFileSync(file, 'utf8').split('\n').forEach((raw, ln) => {
      const l = raw.trim(), rest = l.slice(1).trim();
      if (!l) return;
      if (l.startsWith('##')) chapter = l.slice(2).trim();
      else if (l[0] === '#') {
        const [id, title, side, level, style, first] = rest.split('|').map((s) => s.trim());
        c = { id, name: title, side, level, style, first, blurb: '', ideas: [], lines: [] };
        courses.push(c);
      } else if (l[0] === '>') c.blurb = rest;
      else if (l[0] === '-') c.ideas.push(rest);
      else if (l[0] === '=') name = rest;
      else if (l[0] === '~') c.lines.at(-1).plan = rest;
      else { try { c.lines.push({ id: `${c.id}/${slug(name)}`, name, chapter, ...parseLine(l) }); } catch (e) { errors.push(`${file}:${ln + 1} ${name}: ${e.message}`); } }
    });
  }
  return { courses, errors };
}
/** Ideas behind common positions: "moves | note". Also reads choices.txt, which has moves only. */
export function readNotes(file = 'content/notes.txt') {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('//')).map((l) => {
    const [moves, ...note] = l.split('|');
    return { moves: parseLine(moves).moves, note: note.join('|').trim() };
  });
}
