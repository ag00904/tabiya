import { useEffect, useMemo, useRef, useState } from 'react';
import { Board } from '../Board';
import { fenAfter, findCourse, lib, numbered } from '../data';
import { Engine } from '../engine';
import { gamesFromPgn, getGames, getProfile } from '../chesscom';
import { reviewGames } from '../review';
import { buildPlan } from '../plan';
import { field, personalCourses, setField, useData } from '../store';
import { cloudEnabled, useCloud } from '../cloud';
import { Chess } from 'chess.js';
import { Empty, go, GoogleButton, Meter } from '../ui';
import type { Leak, Report } from '../types';

const CLASSES = ['rapid', 'blitz', 'bullet', 'daily'];

export function Review({ query }: { query: URLSearchParams }) {
  const data = useData();
  const report = field('report', data);
  const linked = field('chesscom', data);
  const [name, setName] = useState(query.get('user') ?? linked?.username ?? report?.username ?? '');
  const [count, setCount] = useState(100);
  const [classes, setClasses] = useState(['rapid', 'blitz', 'daily']);
  const [phase, setPhase] = useState<null | { text: string; done: number; total: number }>(null);
  const [err, setErr] = useState('');
  const abort = useRef<AbortController | null>(null);
  const engine = useRef<Engine | null>(null);
  const cancel = () => { abort.current?.abort(); engine.current?.destroy(); engine.current = null; setPhase(null); };
  useEffect(() => () => { abort.current?.abort(); engine.current?.destroy(); }, []);

  async function run(file?: File) {
    setErr('');
    const ac = new AbortController();
    abort.current = ac;
    try {
      setPhase({ text: 'Finding the player', done: 0, total: 1 });
      const p = file ? { username: name.trim(), avatar: linked?.avatar } : await getProfile(name);
      setPhase({ text: 'Downloading games', done: 0, total: count });
      const raws = file ? gamesFromPgn(await file.text(), p.username).slice(0, count) : await getGames(p.username, count, classes, ac.signal, (n) => setPhase({ text: 'Downloading games', done: n, total: count }));
      if (!raws.length) throw new Error(file ? `That file has no games played by ${p.username}.` : `${p.username} has no finished games in the time controls you picked.`);
      const e = new Engine(Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)));
      engine.current = e;
      const { report: r, games } = await reviewGames(raws, p.username, (fen, depth) => e.evaluate(fen, depth), (done, total) => {
        if (done % 5 === 0 || done === total) setPhase({ text: done === total ? 'Double-checking the biggest mistakes' : 'Stockfish is checking your openings', done, total });
      });
      if (ac.signal.aborted) return;
      setField('chesscom', { username: p.username, avatar: p.avatar });
      setField('report', r);
      setField('plan', buildPlan(r, games));
      e.destroy(); engine.current = null;
      setPhase(null);
    } catch (x) {
      if (ac.signal.aborted) return;
      engine.current?.destroy(); engine.current = null;
      setErr((x as Error).message); setPhase(null);
    }
  }
  useEffect(() => { if (query.get('go') && name) { history.replaceState(null, '', '#/review'); void run(); } }, []);

  return (
    <>
      <h1>Opening check</h1>
      <p className="lead">Reads your public chess.com games, checks the first 12 moves of each with Stockfish and builds your course. No chess.com password needed. To go through one whole game, use <a href="#/game">Game review</a>.</p>
      {phase ? (
        <div className="panel progress" role="status"><h2>{phase.text}</h2><Meter value={phase.done} max={phase.total} label={phase.text} />
          <p className="muted">{phase.done.toLocaleString()} of {phase.total.toLocaleString()}. Everything runs in this tab, so keep it open.</p><button onClick={cancel}>Cancel</button></div>
      ) : (
        <form className="panel review-form" onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <div><label htmlFor="user">chess.com username</label><input id="user" value={name} onChange={(e) => setName(e.target.value)} required autoCapitalize="none" autoComplete="off" spellCheck={false} /></div>
          <div><label htmlFor="n">Recent games</label><select id="n" value={count} onChange={(e) => setCount(+e.target.value)}>{[30, 50, 100, 200, 400].map((n) => <option key={n}>{n}</option>)}</select></div>
          <fieldset><legend>Time controls</legend>{CLASSES.map((c) => <label key={c}><input type="checkbox" checked={classes.includes(c)} onChange={() => setClasses(classes.includes(c) ? classes.filter((x) => x !== c) : [...classes, c])} />{c[0].toUpperCase() + c.slice(1)}</label>)}</fieldset>
          <button className="primary" disabled={!classes.length}>{report ? 'Review again' : 'Review my games'}</button>
          {err && <p className="error" role="alert">{err}</p>}
          <details className="wide"><summary>Use a PGN file instead</summary><p className="muted">Enter your username above, then choose a file of games downloaded from chess.com.</p>
            <input type="file" accept=".pgn,text/plain" aria-label="PGN file of your games" onChange={(e) => { const f = e.target.files?.[0]; if (!f) return; if (!name.trim()) setErr('Enter your username first, so the site knows which side you played.'); else void run(f); }} /></details>
        </form>
      )}
      {report && !phase && <ReportView r={report} />}
    </>
  );
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const date = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function ReportView({ r }: { r: Report }) {
  const [side, setSide] = useState<'white' | 'black'>('white');
  const rows = r.openings.filter((o) => o.side === side);
  const { user } = useCloud();
  return (
    <>
      <div className="report-head">
        <div><h2>{r.username}</h2><p className="muted">{r.games} games, {date(r.from)} to {date(r.to)}. {Object.entries(r.ratings).map(([k, v]) => `${k[0].toUpperCase() + k.slice(1)} ${v}`).join(', ')}.</p></div>
        <a className="button primary" href="#/plan">Open my course</a>
      </div>
      {cloudEnabled && !user && <div className="panel inline"><p>Sign in to keep this review and your progress on every device.</p><GoogleButton /></div>}
      <div className="grid two">
        {(['white', 'black'] as const).map((s) => (
          <article key={s} className="panel"><h3>As {s === 'white' ? 'White' : 'Black'}</h3>
            <div className="figures"><div><b>{r.sides[s].games ? pct(r.sides[s].score) : 'n/a'}</b><span>score</span></div><div><b>{r.sides[s].games ? `${r.sides[s].accuracy}%` : 'n/a'}</b><span>opening accuracy</span></div><div><b>{r.sides[s].games ? `${r.sides[s].exit}%` : 'n/a'}</b><span>winning chances after 12 moves</span></div></div></article>
        ))}
      </div>
      <h2>Moves that cost you most</h2>
      {r.leaks.length ? <Leaks leaks={r.leaks} /> : <p>No clear opening mistakes in these games. Your course focuses on depth instead.</p>}
      <h2>Your openings</h2>
      <div className="seg" role="group" aria-label="Side">{(['white', 'black'] as const).map((s) => <button key={s} aria-pressed={side === s} onClick={() => setSide(s)}>As {s === 'white' ? 'White' : 'Black'}</button>)}</div>
      <div className="scroll"><table>
        <thead><tr><th>Opening</th><th className="num">Games</th><th className="num">Won / drawn / lost</th><th className="num">Score</th><th className="num">Expected</th><th className="num">After opening</th><th className="num">Known theory</th></tr></thead>
        <tbody>{rows.map((o) => {
          const f = lib.openings.families.find((x) => x.name === o.family);
          const d = o.score - o.expected;
          return (
            <tr key={o.family}><th scope="row">{f ? <a href={`#/opening/${f.id}`}>{o.family}</a> : o.family}<small>{o.variations.slice(0, 2).map(([v, n]) => `${v.includes(':') ? v.split(':')[1].trim() : 'Main position'} (${n})`).join(', ')}</small></th>
              <td className="num">{o.games}</td><td className="num">{o.wins} / {o.draws} / {o.losses}</td>
              <td className={`num ${o.games >= 3 && d > 0.05 ? 'good' : o.games >= 3 && d < -0.05 ? 'bad' : ''}`}>{pct(o.score)}</td><td className="num">{pct(o.expected)}</td>
              <td className={`num ${o.exit >= 53 ? 'good' : o.exit < 46 ? 'bad' : ''}`}>{o.exit}%</td><td className="num">{(o.bookPly / 2).toFixed(1)} moves</td></tr>
          );
        })}</tbody></table></div>
      <p className="muted">Expected is the score your ratings predict. "After opening" is your average winning chance at move 12. Known theory is how long the game followed a named line.</p>
    </>
  );
}

function Leaks({ leaks }: { leaks: Leak[] }) {
  const [i, setI] = useState(0);
  const l = leaks[Math.min(i, leaks.length - 1)];
  const v = useMemo(() => {
    const fen = fenAfter(l.path), c = new Chess(fen);
    const a = c.move(l.played); c.undo(); const b = c.move(l.best); c.undo();
    const h = new Chess(); let last: [string, string] | null = null;
    for (const m of l.path) { const x = h.move(m); last = [x.from, x.to]; }
    return { fen, a, b, last };
  }, [l]);
  return (
    <div className="split leaks">
      <div><Board fen={v.fen} side={l.side} lastMove={v.last} shapes={[[v.a.from, v.a.to, 'red'], [v.b.from, v.b.to, 'green']]} />
        <p className="movetext">Red is your move {l.played}, green is {l.best}. Best line: {numbered(l.pv, l.path.length)}</p>
        <div className="row"><a className="button primary" href={`#/train/leaks?mode=learn&line=${encodeURIComponent(`leaks/${l.key}`)}`}>Fix this</a>
          <a className="button" href={`#/analysis?moves=${l.path.join(',')}&side=${l.side}`}>Analyse</a><a className="button" href={l.urls[0]} target="_blank" rel="noreferrer">See the game</a></div></div>
      <ol className="leak-list">{leaks.map((x, n) => (
        <li key={x.key}><button aria-pressed={n === i} onClick={() => setI(n)}><span><b>{numbered([x.played], x.path.length)}</b> instead of {x.best}<small>{x.opening}, as {x.side === 'white' ? 'White' : 'Black'}</small></span><span className="num"><b>−{x.loss}%</b><small>{x.count} of {x.seen} {x.seen === 1 ? 'game' : 'games'}</small></span></button></li>
      ))}</ol>
    </div>
  );
}

const KIND = { leaks: 'Fix', repair: 'Repair', build: 'Build', deepen: 'Deepen' };

export function PlanPage() {
  const data = useData();
  const saved = field('plan', data), goal = field('dailyGoal', data);
  // Lines can be replaced when a course is improved. What is gone is left out of the count.
  const plan = useMemo(() => saved && { ...saved, modules: saved.modules.map((m) => { const c = m.courseId === 'leaks' ? saved.leakCourse : resolve(m.courseId); return { ...m, lineIds: m.lineIds.filter((id) => c?.lines.some((l) => l.id === id)) }; }).filter((m) => m.lineIds.length) }, [saved]);
  if (!plan) return (
    <Empty title="Your course starts with a review"><p>Connect a chess.com username. The site finds the openings and moves that cost you points and turns them into lessons.</p>
      <button className="primary" onClick={() => go('/review')}>Review my games</button></Empty>
  );
  const all = plan.modules.flatMap((m) => m.lineIds), done = all.filter((id) => data.cards[id]).length;
  const next = plan.modules.find((m) => m.lineIds.some((id) => !data.cards[id]));
  const days = Math.ceil((all.length - done) / goal);
  return (
    <>
      <h1>Your course</h1>
      <p className="lead">Built from {plan.username}'s games on {date(plan.created)}. Work from the top; each finished lesson returns for review when you are about to forget it.</p>
      <div className="panel plan-top"><div><Meter value={done} max={all.length} label="Course progress" />
        <p>{done} of {all.length} lessons done. {done < all.length ? `At ${goal} a day you finish in ${days} ${days === 1 ? 'day' : 'days'}.` : 'You have learned everything here. Review your latest games to get the next course.'}</p></div>
        {next ? <a className="button primary" href={planLink(next.courseId, next.lineIds.find((id) => !data.cards[id])!)}>{done ? 'Continue' : 'Start'}</a> : <a className="button primary" href="#/review">Review new games</a>}</div>
      <ol className="plan">{plan.modules.map((m) => {
        const course = m.courseId === 'leaks' ? plan.leakCourse : resolve(m.courseId);
        const lines = m.lineIds.map((id) => course?.lines.find((l) => l.id === id)).filter((l) => !!l);
        const d = lines.filter((l) => data.cards[l.id]).length;
        return (
          <li key={m.id}><header><span className="kind">{KIND[m.kind]}</span><h2>{m.title}</h2><span className="muted">{d} of {lines.length}</span></header><p>{m.why}</p>
            <ul>{lines.map((l) => <li key={l.id} className={data.cards[l.id] ? 'done' : ''}><a href={planLink(m.courseId, l.id)}>{l.name}</a>{l.parent && <span className="muted"> {course?.lines.find((x) => x.id === l.parent)?.name}</span>}</li>)}</ul></li>
        );
      })}</ol>
    </>
  );
}
const resolve = (id: string) => findCourse(id, personalCourses());
const planLink = (course: string, line: string) => `#/train/${encodeURIComponent(course)}?mode=learn&set=plan&line=${encodeURIComponent(line)}`;

/** True when the linked account has played since the last review. */
export function useNewGames() {
  const data = useData();
  const report = field('report', data);
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!report) return;
    const k = `tabiya-checked-${report.username}`;
    if (Date.now() - +(sessionStorage.getItem(k) ?? 0) < 36e5) { setFresh(sessionStorage.getItem(`${k}-new`) === '1'); return; }
    getGames(report.username, 1, report.classes).then(([g]) => {
      const n = !!g && g.url !== report.lastGame && g.end_time * 1000 > report.to;
      sessionStorage.setItem(k, String(Date.now())); sessionStorage.setItem(`${k}-new`, n ? '1' : '0'); setFresh(n);
    }).catch(() => {});
  }, [report?.created]);
  return fresh;
}
