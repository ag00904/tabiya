import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Board } from '../Board';
import { catalogueCourse, findCourse, learnOrder, lib, loadNotes, sideOfPly } from '../data';
import { dueLines, field, getData, openSpots, personalCourses, recordTrial, spotMiss, useData } from '../store';
import { BestMoves } from '../BestMoves';
import { Play } from '../Play';
import { LineTrainer, sideFor, type Mode } from '../Trainer';
import { sound } from '../sound';
import { soundOf } from '../sounds.mjs';
import { Empty, go } from '../ui';
import type { Course, Line } from '../types';

const shuffle = <T,>(a: T[]) => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };

/** Finds a line by id in written, catalogue or personal courses. */
export function resolveLine(id: string): { course: Course; line: Line } | null {
  const courseId = id.slice(0, id.lastIndexOf('/'));
  const course = findCourse(courseId, personalCourses());
  const line = course?.lines.find((l) => l.id === id);
  return course && line ? { course, line } : null;
}

/** #/train/<course>?mode=learn|practice|best|play|drill|trial&line=<id>&set=plan */
export function Train({ courseId, query }: { courseId: string; query: URLSearchParams }) {
  const mode = (query.get('mode') ?? 'learn') as Mode | 'trial' | 'best' | 'play';
  const only = query.get('line');
  const course = findCourse(courseId, personalCourses());
  const queue = useMemo(() => {
    if (!course) return [];
    const mod = query.get('set') === 'plan' ? field('plan')?.modules.find((m) => m.courseId === courseId) : null;
    const lines = mod ? course.lines.filter((l) => mod.lineIds.includes(l.id)) : course.lines;
    if (mode === 'drill') return shuffle(lines);
    const at = lines.findIndex((l) => l.id === only);
    const order = at >= 0 ? [...lines.slice(at), ...lines.slice(0, at)] : lines;
    const first = learnOrder({ ...course, lines });
    if (mode === 'learn') return at >= 0 ? [lines[at], ...first.filter((l) => l.id !== only)] : first.sort((a, b) => +!!getData().cards[a.id] - +!!getData().cards[b.id]);
    return at >= 0 ? order : shuffle(order.filter((l) => getData().cards[l.id])).concat(shuffle(order.filter((l) => !getData().cards[l.id])));
  }, [courseId, mode, only]);
  if (!course || !queue.length) return <Empty title="That course does not exist"><p>It may have been deleted.</p><a className="button" href="#/courses">All courses</a></Empty>;
  const back = course.source === 'leaks' ? '#/plan' : `#/course/${encodeURIComponent(course.id)}`;
  const tabs = <ModeTabs course={course} mode={mode} />;
  if (mode === 'trial') return <>{tabs}<TimeTrial course={course} back={back} /></>;
  if (mode === 'play') return <>{tabs}<nav className="crumbs"><a href={back}>← {course.name}</a></nav><Play key={course.id} course={course} /></>;
  if (mode === 'best') return <>{tabs}<Best course={course} back={back} /></>;
  return <>{tabs}<Queue key={mode} items={queue.map((line) => ({ course, line }))} mode={mode} back={back} title={course.name} /></>;
}

const MODES: [string, string][] = [['learn', 'Learn'], ['practice', 'Practice'], ['best', 'Best moves'], ['play', 'Play a game'], ['drill', 'Drill'], ['trial', 'Time trial']];
function ModeTabs({ course, mode }: { course: Course; mode: string }) {
  const data = useData();
  const n = course.lines.filter((l) => data.cards[l.id]).length;
  const bar = useRef<HTMLElement>(null);
  // On a phone the modes scroll sideways, so bring the current one into view.
  useEffect(() => { const b = bar.current, a = b?.querySelector<HTMLElement>('[aria-current]'); if (b && a) b.scrollLeft = a.offsetLeft - (b.clientWidth - a.offsetWidth) / 2; }, [mode]);
  return (
    <nav className="tabs" aria-label="Training mode" ref={bar}>
      {MODES.filter(([m]) => !['best', 'play'].includes(m) || course.source !== 'leaks').map(([m, l]) => <a key={m} href={`#/train/${encodeURIComponent(course.id)}?mode=${m}`} aria-current={m === mode ? 'page' : undefined}>{l}</a>)}
      <span className="muted">{n} of {course.lines.length} lines learned</span>
    </nav>
  );
}

function Best({ course, back }: { course: Course; back: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { void loadNotes(course).then(() => setReady(true)); }, [course]);
  return <><nav className="crumbs"><a href={back}>← {course.name}</a></nav>{ready ? <BestMoves course={course} /> : <p className="muted loading">Loading the lesson</p>}</>;
}

/** How far a line repeats moves the student has already learned in this course. */
export function knownPlies(course: Course, line: Line, ids: Iterable<string>) {
  let best = 0;
  for (const id of ids) {
    if (id === line.id) continue;
    const l = course.lines.find((x) => x.id === id);
    if (!l) continue;
    let i = 0;
    while (i < l.moves.length && l.moves[i] === line.moves[i]) i++;
    best = Math.max(best, i);
  }
  return Math.min(best, line.moves.length - 2);
}

export function Queue({ items, mode, back, title, puzzle }: { items: { course: Course; line: Line }[]; mode: Mode; back: string; title: string; puzzle?: boolean }) {
  const [i, setI] = useState(0);
  const [clean, setClean] = useState(0);
  const cur = items[i];
  const [ready, setReady] = useState('');
  useEffect(() => { if (cur) void loadNotes(cur.course).then(() => setReady(cur.course.id)); }, [cur?.course.id]);
  if (!cur) return (
    <Empty title="All done"><p>You finished {items.length} {items.length === 1 ? 'line' : 'lines'}, {clean} without a mistake.</p>
      <div className="row centre"><a className="button primary" href={back}>Back</a><a className="button" href="#/">Home</a></div></Empty>
  );
  if (ready !== cur.course.id) return <p className="muted loading">Loading the lesson</p>;
  return (
    <>
      <nav className="crumbs"><a href={back}>← {title}</a><span>{i + 1} of {items.length}</span></nav>
      <LineTrainer key={`${cur.line.id}${i}`} course={cur.course} line={cur.line} mode={mode} puzzle={puzzle} skip={mode === 'learn' ? knownPlies(cur.course, cur.line, Object.keys(getData().cards)) : 0}
        onDone={(m) => { if (!m) setClean((c) => c + 1); }} onNext={() => setI(i + 1)} nextLabel={i + 1 < items.length ? 'Next' : 'Finish'} />
    </>
  );
}

/** Everything the scheduler wants to see today, across all courses. */
export function Practice() {
  const [items] = useState(() => dueLines().map(resolveLine).filter((x) => !!x));
  if (!items.length) return (
    <Empty title="Nothing to review today"><p>Lines you learn come back here just before you would forget them.</p>
      <div className="row centre"><a className="button primary" href={field('plan') ? '#/plan' : '#/courses'}>Learn something new</a></div></Empty>
  );
  return <Queue items={items} mode="practice" back="#/" title="Today's review" />;
}

export function Puzzles() {
  const data = useData();
  const [set, setSet] = useState<{ course: Course; line: Line }[] | null>(null);
  const traps = useMemo(() => lib.courses.flatMap((course) => course.lines.filter((l) => l.puzzleFrom !== null && l.moves.length > l.puzzleFrom + 1).map((line) => ({ course, line }))), []);
  const own = field('plan', data)?.leakCourse;
  if (set) return <Queue items={set} mode="practice" back="#/puzzles" title="Puzzles" puzzle />;
  return (
    <>
      <h1>Opening puzzles</h1>
      <p className="lead">The other side has just gone wrong. Find the moves that punish it.</p>
      <div className="grid two">
        <article className="panel"><h2>Punish the mistake</h2><p>{traps.length} positions from the courses, from Legal's Mate to the mistakes people make most often online.</p>
          <button className="primary" onClick={() => setSet(shuffle(traps).slice(0, 20))}>Start</button></article>
        {!!openSpots(data).length && <article className="panel"><h2>Trouble spots</h2><p>{openSpots(data).length === 1 ? 'A position' : `${openSpots(data).length} positions`} you got wrong in training.</p><a className="button primary" href="#/trouble">Fix them</a></article>}
        <article className="panel"><h2>From your own games</h2>
          {own?.lines.length ? <><p>{own.lines.length} positions where you missed the best move.</p><button className="primary" onClick={() => setSet(shuffle(own.lines).slice(0, 20).map((line) => ({ course: own, line })))}>Start</button></>
            : <><p>Review your chess.com games and your missed chances turn into puzzles.</p><a className="button" href="#/review">Review my games</a></>}
        </article>
      </div>
    </>
  );
}

const TRIAL_SECONDS = 120;
function TimeTrial({ course, back }: { course: Course; back: string }) {
  const best = useData().trials[course.id] ?? 0;
  const pool = useMemo(() => {
    const seen = new Map<string, { moves: string[]; ok: Set<string>; line: Line }>();
    for (const line of course.lines) line.moves.forEach((m, i) => {
      if (sideOfPly(i) !== sideFor(course, line) || i < 2) return;
      const k = line.moves.slice(0, i).join(' ');
      const e = seen.get(k) ?? { moves: line.moves.slice(0, i), ok: new Set<string>(), line };
      e.ok.add(m); seen.set(k, e);
    });
    return shuffle([...seen.values()]);
  }, [course]);
  const [left, setLeft] = useState(-1);
  const [i, setI] = useState(0);
  const [score, setScore] = useState(0);
  const [strikes, setStrikes] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const end = useRef(0);
  const over = left === 0 || strikes >= 3;
  useEffect(() => {
    if (left <= 0 || over) return;
    const t = setInterval(() => setLeft(Math.max(0, Math.ceil((end.current - Date.now()) / 1000))), 200);
    return () => clearInterval(t);
  }, [left > 0, over]);
  useEffect(() => { if (over) recordTrial(course.id, score); }, [over]);
  const pos = pool[i % Math.max(1, pool.length)];
  const view = useMemo(() => {
    const c = new Chess(); let last: [string, string] | null = null;
    for (const m of pos?.moves ?? []) { const x = c.move(m); last = [x.from, x.to]; }
    return { fen: c.fen(), last };
  }, [pos]);
  if (!pos) return <Empty title="These lines are too short for a time trial"><a className="button" href={back}>Back</a></Empty>;
  const begin = () => { end.current = Date.now() + TRIAL_SECONDS * 1000; setScore(0); setStrikes(0); setAnswer(null); setLeft(TRIAL_SECONDS); };
  const side = sideFor(course, pos.line);
  return (
    <>
      <nav className="crumbs"><a href={back}>← {course.name}</a></nav>
      <div className="trainer">
        <Board fen={view.fen} side={side} lastMove={view.last} movable={left > 0 && !over && !answer ? side : null} quiet onMove={(san) => {
          if (pos.ok.has(san)) { sound(soundOf(san)); setScore(score + 1); setI(i + 1); } else {
            sound('wrong'); if (course.source !== 'leaks') spotMiss({ path: pos.moves, want: [...pos.ok], line: pos.line.id, tried: san }); setStrikes(strikes + 1); setAnswer([...pos.ok].join(' or '));
            setTimeout(() => { setAnswer(null); setI((x) => x + 1); }, 1600);
            return 'wrong';
          }
        }} />
        <section className="coach" aria-live="polite">
          <header><p>Time trial as {side === 'white' ? 'White' : 'Black'}</p><h1>{course.name}</h1></header>
          {left < 0 ? <div className="finish"><p>Random positions from this course. Play the right move, as many as you can in two minutes. Three mistakes end the run.</p><button className="primary" onClick={begin}>Start the clock</button></div>
            : <>
              <div className="figures"><div><b>{score}</b><span>solved</span></div><div><b>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</b><span>left</span></div><div><b>{strikes}/3</b><span>mistakes</span></div></div>
              {answer && <p className="wrong">The move was {answer}.</p>}
              {over && <div className="finish"><h2>{score >= best && score > 0 ? `New best: ${score}` : `You solved ${score}`}</h2><div className="row"><button className="primary" onClick={() => { setI(i + 1); begin(); }}>Go again</button><a className="button" href={back}>Back</a></div></div>}
            </>}
          <p className="muted">Your best: {best}</p>
        </section>
      </div>
    </>
  );
}

/** Kept here so opening pages can jump straight into a catalogue course. */
export const trainFamily = (famId: string, side: 'white' | 'black', mode: string, line?: string) => {
  const f = lib.openings.families.find((x) => x.id === famId)!;
  go(`/train/${encodeURIComponent(catalogueCourse(f, side).id)}?mode=${mode}${line ? `&line=${encodeURIComponent(line)}` : ''}`);
};
