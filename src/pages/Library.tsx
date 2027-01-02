import { useMemo, useState } from 'react';
import { Board } from '../Board';
import { coursePgn } from '../play.mjs';
import { catalogueCourse, fenAfter, findCourse, lib, loadNotes, numbered, often } from '../data';
import { customs, dueAt, personalCourses, setCustom, useData, type Data } from '../store';
import { Empty, go, Meter } from '../ui';
import { trainFamily } from './Train';
import { when } from '../Trainer';
import type { Course, Line, Side } from '../types';

const enc = encodeURIComponent;
const learned = (c: Course, d: Data) => c.lines.filter((l) => d.cards[l.id]).length;

const FIRST: [string, string][] = [['all', 'All first moves'], ['e4 e5', '1.e4 e5'], ['e4', '1.e4, other replies'], ['d4', '1.d4'], ['other', 'Flank openings']];
const group = (m: string) => (m.startsWith('e4 e5') ? 'e4 e5' : m.startsWith('e4') ? 'e4' : m.startsWith('d4') ? 'd4' : 'other');

export function Openings() {
  const [q, setQ] = useState('');
  const [first, setFirst] = useState('all');
  const fams = lib.openings.families;
  const term = q.trim().toLowerCase();
  const list = fams.filter((f) => (first === 'all' || group(f.moves) === first) && (!term || f.name.toLowerCase().includes(term) || f.ecos.toLowerCase().includes(term)));
  const hits = useMemo(() => (term.length < 2 ? [] : lib.openings.lines.map((l, i) => [i, l] as const).filter(([, l]) => l[1].toLowerCase().includes(term) || l[0].toLowerCase() === term).slice(0, 40)), [term]);
  return (
    <>
      <h1>All openings</h1>
      <p className="lead">{lib.openings.lines.length.toLocaleString()} named lines in {fams.length} openings. Learn any of them from either side.</p>
      <div className="filters">
        <input type="search" aria-label="Search openings" placeholder="Search by name or ECO code, e.g. Najdorf or B90" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="First moves" value={first} onChange={(e) => setFirst(e.target.value)}>{FIRST.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
      <ul className="list">
        {list.map((f) => (
          <li key={f.id}><a href={`#/opening/${f.id}`}><span><b>{f.name}</b><small>{numbered(f.moves.split(' '))}</small></span><span className="muted">{f.ecos}</span><span className="num">{f.lines.length} {f.lines.length === 1 ? 'line' : 'lines'}</span></a></li>
        ))}
      </ul>
      {!!hits.length && <><h2>Matching variations</h2><ul className="list">
        {hits.map(([i, [eco, name, m]]) => { const f = fams.find((x) => x.lines.includes(i))!; return <li key={i}><a href={`#/opening/${f.id}?line=${i}`}><span><b>{name}</b><small>{numbered(m.split(' '))}</small></span><span className="muted">{eco}</span></a></li>; })}
      </ul></>}
      {!list.length && !hits.length && <p className="muted">Nothing matches "{q}". Try part of the name, such as "Sicil".</p>}
    </>
  );
}

export function Opening({ id, query }: { id: string; query: URLSearchParams }) {
  const data = useData();
  const fam = lib.openings.families.find((f) => f.id === id);
  const [side, setSide] = useState<Side>(fam?.side ?? 'white');
  const wanted = query.get('line');
  const course = fam && catalogueCourse(fam, side);
  const [pick, setPick] = useState<string | null>(() => (wanted && course?.lines.find((l) => l.moves.join(' ') === lib.openings.lines[+wanted]?.[2])?.id) || null);
  if (!fam || !course) return <Empty title="Opening not found"><a className="button" href="#/openings">All openings</a></Empty>;
  const sel = course.lines.find((l) => l.id.split('/')[1] === pick?.split('/')[1]) ?? course.lines[0];
  const moves = sel?.moves ?? fam.moves.split(' ');
  const guides = lib.courses.filter((c) => { const f = c.first.split(' ').filter((t) => !/^\d/.test(t)).join(' '); return f.startsWith(fam.moves) || c.name.startsWith(fam.name.replace(/ (Defense|Game)$/, '')); });
  return (
    <>
      <nav className="crumbs"><a href="#/openings">← All openings</a></nav>
      <div className="split">
        <div className="sticky">
          <Board fen={fenAfter(moves)} side={side} />
          <p className="movetext">{numbered(moves)}</p>
          <div className="row">
            <button className="primary" disabled={!sel} onClick={() => trainFamily(fam.id, side, 'learn', sel.id)}>Learn this line</button>
            <a className="button" href={`#/analysis?moves=${moves.join(',')}&side=${side}`}>Analyse</a>
          </div>
        </div>
        <div>
          <p className="muted">{fam.ecos}</p><h1>{fam.name}</h1>
          <div className="seg" role="group" aria-label="Side to play">{(['white', 'black'] as Side[]).map((s) => <button key={s} aria-pressed={side === s} onClick={() => setSide(s)}>Play as {s === 'white' ? 'White' : 'Black'}</button>)}</div>
          <Modes course={course} data={data} />
          {!!guides.length && <><h2>Courses with written notes</h2><ul className="list">{guides.map((c) => <li key={c.id}><a href={`#/course/${c.id}`}><span><b>{c.name}</b><small>{c.blurb}</small></span><span className="num">{c.lines.length} lines</span></a></li>)}</ul></>}
          <h2>Named lines</h2>
          <LineList course={course} data={data} selected={sel?.id} onPick={(l) => setPick(l.id)} />
        </div>
      </div>
    </>
  );
}

function Modes({ course, data }: { course: Course; data: Data }) {
  const n = learned(course, data), base = `#/train/${enc(course.id)}`;
  return (
    <div className="modes">
      <Meter value={n} max={course.lines.length} label="Lines learned" />
      <p className="muted">{n} of {course.lines.length} lines learned</p>
      <div className="row">
        <a className="button primary" href={`${base}?mode=learn`}>{n ? 'Continue learning' : 'Start learning'}</a>
        <a className="button" href={`${base}?mode=practice`}>Practise from memory</a>
        <a className="button" href={`${base}?mode=best`}>Find the best moves</a>
        <a className="button" href={`${base}?mode=play`}>Play a game</a>
        <a className="button" href={`${base}?mode=drill`}>Drill</a>
        <a className="button" href={`${base}?mode=trial`}>Time trial</a>
      </div>
    </div>
  );
}

/** Shows a line from where it leaves its parent, so that similar lines are easy to tell apart. */
const preview = (l: Line) => {
  const from = l.parent && l.branch ? l.branch - 1 : 0;
  return `${from ? '... ' : ''}${numbered(l.moves.slice(from, from + 12), from)}${l.moves.length > from + 12 ? ' ...' : ''}`;
};

function LineList({ course, data, selected, onPick }: { course: Course; data: Data; selected?: string; onPick: (l: Line) => void }) {
  const chapters = [...new Set(course.lines.map((l) => l.chapter))];
  const many = course.lines.length > 30;
  return (
    <div className="chapters">
      {chapters.map((ch) => {
        const ls = course.lines.filter((l) => l.chapter === ch);
        const body = <ul>{ls.map((l) => {
          const c = data.cards[l.id];
          return (
            <li key={l.id} className={`${l.id === selected ? 'sel' : ''} ${l.parent ? 'child' : ''}`}>
              <button className="pick" onClick={() => onPick(l)}><b>{l.name}</b><small>{preview(l)}</small></button>
              <span className="muted">{c ? `Review ${when(dueAt(c))}` : often(l)}</span>
              <a className="button small" href={`#/train/${enc(course.id)}?mode=${c ? 'practice' : 'learn'}&line=${enc(l.id)}`} aria-label={`${c ? 'Practise' : 'Learn'} ${l.name}`}>{c ? 'Practise' : 'Learn'}</a>
            </li>
          );
        })}</ul>;
        return many ? <details key={ch} open={ls.some((l) => l.id === selected) || chapters.length < 3}><summary>{ch} <span className="muted">{ls.length}</span></summary>{body}</details>
          : <section key={ch}><h3>{ch}</h3>{body}</section>;
      })}
    </div>
  );
}

/** When a course was last practised, 0 for never. */
export const lastUsed = (c: Course, d: Data) => Math.max(0, ...c.lines.map((l) => d.cards[l.id]?.last ?? 0));

export function Courses() {
  const data = useData();
  const [side, setSide] = useState('all');
  const [q, setQ] = useState('');
  const term = q.trim().toLowerCase();
  const [level, setLevel] = useState('all');
  // The courses somebody is working on come first, the latest one at the front.
  const list = lib.courses.filter((c) => (side === 'all' || c.side === side) && (level === 'all' || c.level === level) && (!term || `${c.name} ${c.style} ${c.first}`.toLowerCase().includes(term))).map((c) => ({ c, t: lastUsed(c, data) })).sort((a, b) => b.t - a.t).map((x) => x.c);
  const mine = customs(data);
  return (
    <>
      <h1>Courses</h1>
      <p className="lead">{lib.courses.length} openings with notes on the ideas behind the moves. Learn, practise from memory, drill or race the clock.</p>
      <div className="filters">
        <input type="search" aria-label="Search courses" placeholder="Search courses, e.g. gambit or London" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Side" value={side} onChange={(e) => setSide(e.target.value)}><option value="all">White and Black</option><option value="white">For White</option><option value="black">For Black</option></select>
        <select aria-label="Level" value={level} onChange={(e) => setLevel(e.target.value)}><option value="all">Every level</option><option>Beginner</option><option>Intermediate</option><option>Advanced</option></select>
        <a className="button" href="#/create">Import your own course</a>
      </div>
      {!!mine.length && <><h2>Your courses</h2><div className="grid">{mine.map((c) => <Card key={c.id} c={c} data={data} />)}</div><h2>Course library</h2></>}
      <div className="grid">{list.map((c) => <Card key={c.id} c={c} data={data} />)}</div>
      {!list.length && <p className="muted">No course matches. Every named opening can also be learned under <a href="#/openings">Openings</a>.</p>}
    </>
  );
}

export function Card({ c, data }: { c: Course; data: Data }) {
  const fen = useMemo(() => fenAfter(c.first ? c.first.split(' ').filter((t) => !/^\d+\.+$/.test(t)) : c.lines[0]?.moves.slice(0, 8) ?? []), [c]);
  const n = learned(c, data);
  return (
    <a className="card" href={`#/course/${enc(c.id)}`}>
      <Diagram fen={fen} side={c.side} />
      <div><h3>{c.name}</h3><p>{c.side === 'white' ? 'White' : 'Black'}, {c.level.toLowerCase()}, {c.style.toLowerCase()}</p>
        <Meter value={n} max={c.lines.length} label="Lines learned" /><small className="muted">{n ? `${n} of ${c.lines.length} lines learned` : `${c.lines.length} ${c.lines.length === 1 ? 'line' : 'lines'}`}</small></div>
    </a>
  );
}

const ROLE: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
/** Light static diagram for lists, drawn with the board's own piece images. */
export function Diagram({ fen, side }: { fen: string; side: Side }) {
  const cells = fen.split(' ')[0].split('/').flatMap((r) => [...r].flatMap((ch) => (/\d/.test(ch) ? Array(+ch).fill('') : [ch])));
  const v = side === 'white' ? cells : [...cells].reverse();
  return <div className="diagram cg-wrap" aria-hidden="true">{v.map((p, i) => <span key={i} className={(i + Math.floor(i / 8)) % 2 ? 'd' : 'l'}>{p && <PieceEl cls={`${ROLE[p.toLowerCase()]} ${p === p.toUpperCase() ? 'white' : 'black'}`} />}</span>)}</div>;
}
const PieceEl = ({ cls }: { cls: string }) => <i ref={(n) => { if (n && !n.firstChild) { const p = document.createElement('piece'); p.className = cls; n.append(p); } }} />;

async function savePgn(c: Course) {
  await loadNotes(c);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([coursePgn(c)], { type: 'application/x-chess-pgn' }));
  a.download = `${c.name.replace(/[^\w' -]+/g, '')}.pgn`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function CoursePage({ id }: { id: string }) {
  const data = useData();
  const c = findCourse(id, personalCourses(data));
  const [pick, setPick] = useState<string | null>(null);
  if (!c) return <Empty title="Course not found"><a className="button" href="#/courses">All courses</a></Empty>;
  const sel = c.lines.find((l) => l.id === pick) ?? c.lines[0];
  return (
    <>
      <nav className="crumbs"><a href="#/courses">← Courses</a></nav>
      <div className="split">
        <div className="sticky"><Board fen={fenAfter(sel.moves)} side={c.side} /><p className="movetext"><b>{sel.name}.</b> {numbered(sel.moves)}</p></div>
        <div>
          <p className="muted">{c.side === 'white' ? 'For White' : 'For Black'}, {c.level.toLowerCase()}, {c.style.toLowerCase()}</p>
          <h1>{c.name}</h1><p className="lead">{c.blurb}</p>
          {!!c.ideas.length && <><h2>Key ideas</h2><ul className="ideas">{c.ideas.map((x) => <li key={x}>{x}</li>)}</ul></>}
          <Modes course={c} data={data} />
          {c.source === 'course' && <p className="muted">Learning starts with the lines you will meet most. The numbers show how often each one comes up when people play this opening.</p>}
          <LineList course={c} data={data} selected={sel.id} onPick={(l) => setPick(l.id)} />
          <div className="row"><button onClick={() => void savePgn(c)}>Save as PGN</button><small className="grow">All lines with their notes, for a lichess study or any chess program.</small></div>
          {c.source === 'custom' && <button className="danger" onClick={(e) => {
            const b = e.currentTarget;
            if (b.dataset.sure) { setCustom(c.id, null); go('/courses'); } else { b.dataset.sure = '1'; b.textContent = 'Press again to delete this course'; }
          }}>Delete this course</button>}
        </div>
      </div>
    </>
  );
}
