import { Chess } from 'chess.js';
import { hash, posKey } from './chesslib.mjs';
import type { Course, Family, Line, OpeningsData, Side } from './types';

const get = <T,>(name: string): Promise<T> =>
  fetch(`${import.meta.env.BASE_URL}data/${name}.json`).then((r) => {
    if (!r.ok) throw new Error(`Could not load ${name}`);
    return r.json();
  });

export interface Library {
  openings: OpeningsData;
  names: Record<string, number>;
  book: Set<string>;
  courses: Course[];
  /** Written ideas by "position move", for the game review. Filled by loadIdeas. */
  ideas: Record<string, string>;
}
type RawCourse = Omit<Course, 'lines'> & { lines: { id: string; name: string; chapter: string; moves: string; parent?: string; p?: number; f?: number; w?: number; r?: number }[] };
export let lib: Library;

export async function loadLibrary() {
  const [openings, b, raw] = await Promise.all([
    get<OpeningsData>('openings'), get<{ names: Record<string, number>; book: string[] }>('book'), get<RawCourse[]>('courses'),
  ]);
  const courses = raw.map((c): Course => ({ ...c, lines: c.lines.map((l) => ({ id: l.id, name: l.name, chapter: l.chapter, moves: l.moves.split(' '), notes: {}, puzzleFrom: l.p ?? null, parent: l.parent, branch: l.f, weight: l.w, rank: l.r ?? l.w })) }));
  lib = { openings, names: b.names, book: new Set(b.book), courses, ideas: {} };
}

/** How often a line comes up, in words. Empty when it is not known. */
export function often(l: Line) {
  if (!l.weight || l.weight < 0.004) return '';
  return l.weight >= 0.1 ? `${Math.round(l.weight * 100)}% of games` : `1 in ${l.weight > 0.02 ? Math.round(1 / l.weight) : Math.round(1 / l.weight / 10) * 10} games`;
}

/** The order to learn a course in: what comes up most, with the line a branch leaves always before the branch. */
export function learnOrder(course: Course): Line[] {
  const left = [...course.lines].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0)), done = new Set<string>(), out: Line[] = [];
  if (!left.some((l) => l.weight)) return course.lines;
  const byId = new Map(left.map((l) => [l.id, l]));
  const add = (l: Line) => {
    if (done.has(l.id)) return;
    done.add(l.id);
    const p = l.parent && byId.get(l.parent);
    if (p) add(p);
    out.push(l);
  };
  left.forEach(add);
  return out;
}

export const familyOf = (name: string) => name.split(':')[0].split(',')[0].trim();
export const sideOfPly = (ply: number): Side => (ply % 2 === 0 ? 'white' : 'black');

/** Name of a position, if it has one. */
export function openingAt(fen: string) {
  const i = lib.names[posKey(fen)];
  return i === undefined ? null : { eco: lib.openings.lines[i][0], name: lib.openings.lines[i][1] };
}

/** Deepest named position along a move list. */
export function openingOf(moves: string[]) {
  const chess = new Chess();
  let found: { eco: string; name: string } | null = null;
  for (const m of moves) { chess.move(m); found = openingAt(chess.fen()) ?? found; }
  return found;
}

export function bookMoves(fen: string) {
  const chess = new Chess(fen);
  return chess.moves({ verbose: true }).filter((m) => lib.book.has(posKey(m.after)))
    .map((m) => ({ san: m.san, name: openingAt(m.after)?.name ?? null }));
}

const cache = new Map<string, Course>();

/** Turns every named line of an opening family into a trainable course for one side. */
export function catalogueCourse(fam: Family, side: Side): Course {
  const id = `cat:${fam.id}:${side}`;
  let c = cache.get(id);
  if (c) return c;
  const lines: Line[] = fam.lines.map((i) => {
    const [eco, name, m, more] = lib.openings.lines[i];
    const rest = name.includes(':') ? name.slice(name.indexOf(':') + 1).trim() : 'Main position';
    return {
      id: `${id}/${hash(m)}`, name: `${rest} (${eco})`, chapter: rest.split(',')[0], moves: `${m} ${more}`.trim().split(' '), notes: {}, puzzleFrom: null, branch: m.split(' ').length,
    };
  }).filter((l) => l.moves.length >= (side === 'white' ? 1 : 2));
  c = {
    id, name: fam.name, side, level: 'All levels', style: fam.ecos, first: numbered(fam.moves.split(' ')),
    blurb: `Every named line of the ${fam.name}, played on until the opening is over, from the ${side} side, with the idea behind every move.`, ideas: [], lines, source: 'catalogue',
  };
  cache.set(id, c);
  return c;
}

/** Named lines that start with the opening of a written course. They widen what counts as a good move there. */
export function namedLines(course: Course): { lines: Line[]; notes: Promise<unknown> } {
  if (course.source !== 'course') return { lines: [], notes: Promise.resolve() };
  const first = course.first.split(' ').filter((t) => !/^\d/.test(t)), out: Line[] = [], notes: Promise<void>[] = [];
  for (const fam of lib.openings.families) {
    const c = catalogueCourse(fam, course.side), lines = c.lines.filter((l) => first.every((m, i) => l.moves[i] === m));
    if (lines.length) { notes.push(loadNotes(c)); out.push(...lines); }
  }
  return { lines: out, notes: Promise.all(notes) };
}

/** The review works without these, so a failed download is not fatal. */
export const loadIdeas = () => get<Record<string, string>>('ideas').then((x) => { lib.ideas = x; }).catch(() => {});

let popular: Promise<Record<string, Record<string, number>>> | null = null;
/** How often each reply is played, by position. Practice games work without it, so a failed download is not fatal. */
export const loadPopular = () => (popular ??= get<Record<string, Record<string, number>>>('popular').catch((): Record<string, Record<string, number>> => { popular = null; return {}; }));

const loading = new Map<string, Promise<void>>();
/** Fetches the explanations for a course the first time it is trained. Lines work without them, so a failed download is not fatal. */
export function loadNotes(course: Course): Promise<void> {
  if (course.source !== 'course' && course.source !== 'catalogue') return Promise.resolve();
  let p = loading.get(course.id);
  if (!p) {
    const file = course.source === 'course' ? `notes/${course.id}` : `openings/${course.id.split(':')[1]}`;
    p = get<{ texts: string[]; lines: Record<string, number[]>; ends?: Record<string, string> }>(file).then(({ texts, lines, ends }) => {
      for (const l of course.lines) l.end = ends?.[l.id];
      for (const l of course.lines) (lines[l.id] ?? lines[l.id.split('/')[1]] ?? []).forEach((t, i) => { l.notes[i] = texts[t]; });
    }).catch(() => { loading.delete(course.id); });
    loading.set(course.id, p);
  }
  return p;
}

export function findCourse(id: string, extra: Course[] = []): Course | undefined {
  if (id.startsWith('cat:')) {
    const [, fam, side] = id.split(':');
    const f = lib.openings.families.find((x) => x.id === fam);
    return f && catalogueCourse(f, side as Side);
  }
  return lib.courses.find((c) => c.id === id) ?? extra.find((c) => c.id === id);
}

export function numbered(moves: string[], from = 0): string {
  return moves.map((m, i) => {
    const p = from + i;
    return p % 2 === 0 ? `${p / 2 + 1}. ${m}` : i === 0 ? `${(p + 1) / 2}... ${m}` : m;
  }).join(' ');
}

export function fenAfter(moves: string[]): string {
  const chess = new Chess();
  for (const m of moves) chess.move(m);
  return chess.fen();
}
