import { catalogueCourse, lib } from './data';
import { leakTitle, type ReviewedGame } from './review';
import type { Course, Line, OpeningStat, Plan, PlanModule, Report, Side } from './types';

const strip = (s: string) => s.split(' ').filter((t) => !/^\d+\.+$/.test(t));
const common = (a: string[], b: string[]) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Written courses that answer an opening with an easier system than the main lines. */
const ANSWERS: Record<string, string> = {
  'white|Sicilian Defense': 'alapin', 'white|French Defense': 'french-advance', 'white|Caro-Kann Defense': 'caro-advance',
  'white|Scandinavian Defense': 'beat-the-scandinavian',
};
/** Courses for one reply of the opponent. They repair a weak spot, but are not an answer to everything. */
const PARTIAL = new Set([...Object.values(ANSWERS), 'smith-morra', 'grand-prix', 'beat-the-london']);
const STARTERS: Record<string, [novice: string, club: string, strong: string]> = {
  white: ['italian', 'italian', 'ruy-lopez'],
  e4: ['open-games-black', 'caro-kann', 'najdorf'],
  d4: ['qgd-black', 'slav', 'nimzo-indian'],
};

export function leakCourse(report: Report): Course {
  return {
    id: 'leaks', name: 'Your repeated mistakes', side: 'white', level: 'Personal', style: 'From your games', first: '',
    blurb: `Positions from ${report.username}'s games where the same kind of slip cost the most.`, ideas: [], source: 'leaks',
    lines: report.leaks.map((l): Line => ({
      id: `leaks/${l.key}`, name: leakTitle(l), chapter: l.side === 'white' ? 'As White' : 'As Black',
      moves: [...l.path, ...l.pv], puzzleFrom: l.path.length,
      notes: { [l.path.length]: `You played ${l.played} here ${l.count === 1 ? 'once' : `${l.count} times`}. ${l.best} keeps about ${l.loss} percentage points more of your winning chances.` },
    })),
  };
}

function courseFor(side: Side, family: string, games: ReviewedGame[]): Course {
  const count = (c: Course) => { const f = strip(c.first); return games.filter((g) => common(f, g.moves) === f.length).length; };
  const best = lib.courses.filter((c) => c.side === side).map((c) => [count(c), strip(c.first).length, c] as const)
    .sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
  if (best && best[0] >= games.length / 2) return best[2];
  const named = lib.courses.find((c) => c.side === side && c.name === family);
  if (named) return named;
  const answer = lib.courses.find((c) => c.id === ANSWERS[`${side}|${family}`]);
  if (answer) return answer;
  const fam = lib.openings.families.find((f) => f.name === family);
  return fam ? catalogueCourse(fam, side) : lib.courses.find((c) => c.id === STARTERS[side === 'white' ? 'white' : 'e4'][1])!;
}

/** Lines closest to what the player really meets come first. */
export function pickLines(course: Course, games: ReviewedGame[], max: number): string[] {
  const usable = course.lines.filter((l) => course.source !== 'catalogue' || l.moves.length >= 5);
  const pool = usable.length ? usable : course.lines;
  return pool.map((l, i) => ({ l, i, hit: games.reduce((s, g) => s + common(l.moves, g.moves) ** 2, 0) }))
    .sort((a, b) => b.hit - a.hit || (b.l.rank ?? 0) - (a.l.rank ?? 0) || a.i - b.i).slice(0, max).map((x) => x.l.id);
}

export function buildPlan(report: Report, games: ReviewedGame[]): Plan {
  const leaks = leakCourse(report);
  const modules: PlanModule[] = [];
  const used = new Set<string>();
  const covers = new Set<ReviewedGame>();
  const perModule = report.rating < 1000 ? 8 : report.rating < 1600 ? 12 : 16;
  const add = (kind: PlanModule['kind'], course: Course, title: string, why: string, sample: ReviewedGame[], max = perModule) => {
    if (used.has(course.id)) return;
    used.add(course.id);
    sample.forEach((g) => covers.add(g));
    modules.push({ id: `${kind}:${course.id}`, kind, title, why, courseId: course.id, lineIds: pickLines(course, sample, max) });
  };
  const of = (o: OpeningStat) => games.filter((g) => g.side === o.side && g.family === o.family);

  if (leaks.lines.length) {
    const repeated = report.leaks.filter((l) => l.count > 1).length;
    modules.push({
      id: 'leaks', kind: 'leaks', courseId: 'leaks', title: 'Fix the moves that cost you most', lineIds: leaks.lines.map((l) => l.id),
      why: `The most expensive opening mistakes in your last ${report.games} games.${repeated ? ` ${repeated === leaks.lines.length ? (repeated === 1 ? 'It' : 'All of them') : repeated} came up more than once, so fixing ${repeated === 1 ? 'that' : 'those'} pays off quickly.` : ''}`,
    });
  }

  // Weak spots: played often, scoring under expectation or leaving the opening worse.
  const enough = Math.max(3, Math.round(report.games * 0.04));
  const known = report.openings.filter((o) => o.family !== 'Uncommon opening');
  const need = (o: OpeningStat) => o.games * (Math.max(0, o.expected - o.score) + Math.max(0, 50 - o.exit) / 50);
  known.filter((o) => o.games >= enough && need(o) > 0.08 * o.games).sort((a, b) => need(b) - need(a)).slice(0, 4).forEach((o) => {
    const course = courseFor(o.side, o.family, of(o));
    const facts = [`You scored ${pct(o.score)} in ${o.games} games as ${o.side === 'white' ? 'White' : 'Black'}, against ${pct(o.expected)} expected from the ratings.`];
    if (o.exit < 48) facts.push(`You left the opening with about ${o.exit}% winning chances on average.`);
    if (ANSWERS[`${o.side}|${o.family}`] === course.id && !course.id.startsWith('beat')) facts.push(`${course.name.split(':')[0]} is a simpler system that avoids most of the theory.`);
    add('repair', course, `Repair: ${o.family}`, facts.join(' '), of(o));
  });

  // Every player needs one answer for each situation.
  const tier = report.rating < 1000 ? 0 : report.rating < 1700 ? 1 : 2;
  const slots: { key: string; side: Side; match: (g: ReviewedGame) => boolean; label: string }[] = [
    { key: 'white', side: 'white', match: () => true, label: 'as White' },
    { key: 'e4', side: 'black', match: (g) => g.moves[0] === 'e4', label: 'against 1.e4' },
    { key: 'd4', side: 'black', match: (g) => g.moves[0] === 'd4', label: 'against 1.d4' },
  ];
  for (const s of slots) {
    const sample = games.filter((g) => g.side === s.side && s.match(g));
    const covered = modules.some((m) => {
      const c = lib.courses.find((x) => x.id === m.courseId);
      const f = c && strip(c.first)[0];
      return c && c.side === s.side && !PARTIAL.has(c.id) && (s.key === 'white' || f === s.key);
    });
    // An opening already being repaired counts as the answer when it is a regular choice.
    if (covered || (sample.length > 0 && sample.filter((g) => covers.has(g)).length >= sample.length * 0.25)) continue;
    const main = known.filter((o) => o.side === s.side).map((o) => ({ o, n: sample.filter((g) => g.family === o.family).length })).sort((a, b) => b.n - a.n)[0];
    const played = lib.courses.filter((c) => c.side === s.side && !PARTIAL.has(c.id) && (s.side === 'white' || strip(c.first)[0] === s.key))
      .map((c) => ({ c, n: sample.filter((g) => common(strip(c.first), g.moves) === strip(c.first).length).length }))
      .sort((a, b) => b.n - a.n)[0];
    const own = played && played.n >= Math.max(2, sample.length * 0.15);
    const regular = !own && main && main.n >= Math.max(3, sample.length * 0.25);
    const course = own ? played.c : regular ? courseFor(s.side, main.o.family, of(main.o)) : lib.courses.find((c) => c.id === STARTERS[s.key][tier])!;
    add('build', course, `Build your answer ${s.label}: ${course.name}`, own
      ? `You already reach this in ${played.n} of ${sample.length} games ${s.label}. Learning it properly gives you one reliable choice.`
      : regular ? `The ${main.o.family} is what you reach most, in ${main.n} of ${sample.length} games ${s.label}. This gives you a firm plan for it.`
      : sample.length ? `Your ${sample.length} games ${s.label} are spread over many openings. One main choice makes your study time count.`
        : `There were no games ${s.label} in this review, so this is a solid choice for your rating.`, sample);
  }

  const strong = known.filter((o) => o.games >= enough && o.score >= o.expected && o.exit >= 50).sort((a, b) => b.games * (b.score - b.expected + 0.05) - a.games * (a.score - a.expected + 0.05))[0];
  if (strong) add('deepen', courseFor(strong.side, strong.family, of(strong)), `Go deeper: ${strong.family}`,
    `Your best results as ${strong.side === 'white' ? 'White' : 'Black'} come here: ${pct(strong.score)} from ${strong.games} games. More depth makes it a reliable weapon.`, of(strong));

  return { created: Date.now(), username: report.username, modules, leakCourse: leaks };
}
