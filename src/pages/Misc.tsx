import { useState } from 'react';
import { hash, parsePgn } from '../chesslib.mjs';
import { cloudEnabled, useCloud } from '../cloud';
import { lib, numbered, openingOf } from '../data';
import { resolveLine } from './Train';
import { dueLines, field, getData, mergeIn, openSpots, personalCourses, setCustom, setField, streak, today, useData } from '../store';
import { GoogleButton, go, LinkChesscom, Meter } from '../ui';
import { Card, Diagram, lastUsed } from './Library';
import { useNewGames } from './Review';
import type { Side } from '../types';

export function Home() {
  const data = useData();
  const { user } = useCloud();
  const plan = field('plan', data), linked = field('chesscom', data), goal = field('dailyGoal', data);
  const fresh = useNewGames();
  const started = plan || Object.keys(data.cards).length > 0 || user;
  if (!started) return <Welcome />;
  const due = dueLines(data).filter(resolveLine).length, did = data.days[today()] ?? 0, run = streak(data);
  const spots = openSpots(data).length;
  const mine = [...lib.courses, ...personalCourses(data).filter((c) => c.source === 'custom')].map((c) => ({ c, t: lastUsed(c, data) })).filter((x) => x.t).sort((a, b) => b.t - a.t).slice(0, 3);
  const next = plan?.modules.find((m) => m.lineIds.some((id) => !data.cards[id] && (m.courseId === 'leaks' || resolveLine(id))));
  return (
    <>
      <h1>{user ? `Hello ${user.name.split(' ')[0]}` : linked ? `Hello ${linked.username}` : 'Welcome back'}</h1>
      {fresh && <div className="panel inline"><p>You have played new games since your last review.</p><button className="primary" onClick={() => go('/review?go=1')}>Update my course</button></div>}
      <div className="grid two">
        <article className="panel big"><h2>{due ? `${due} ${due === 1 ? 'line' : 'lines'} to review` : 'Reviews are done'}</h2>
          <p>{due ? 'Go through them now, while you can still just about remember them.' : 'Nothing is close to being forgotten. A good moment to learn something new.'}</p>
          {due ? <a className="button primary" href="#/practice">Start review</a> : <a className="button" href="#/courses">Browse courses</a>}</article>
        <article className="panel big">{plan ? <><h2>{next ? next.title : 'Course finished'}</h2><p>{next ? next.why : 'Review your latest games to get the next one.'}</p><a className="button primary" href={next ? '#/plan' : '#/review'}>{next ? 'Continue my course' : 'Review my games'}</a></>
          : <><h2>{linked ? `Review ${linked.username}'s games` : 'Link your chess.com account'}</h2><p>Your games decide what your course teaches first.</p>{linked ? <button className="primary" onClick={() => go('/review?go=1')}>Review my games</button> : <LinkChesscom button="Link and review" onLinked={() => go('/review?go=1')} />}</>}</article>
      </div>
      {spots > 0 && <div className="panel inline"><p>{spots === 1 ? 'There is 1 position' : `There are ${spots} positions`} you got wrong in practice. A round takes a minute or two.</p><a className="button" href="#/trouble">Fix trouble spots</a></div>}
      <div className="panel"><div className="figures"><div><b>{did} / {goal}</b><span>lines today</span></div><div><b>{run}</b><span>day streak</span></div><div><b>{Object.keys(data.cards).length}</b><span>lines learned</span></div></div><Meter value={did} max={goal} label="Daily goal" /><Activity days={data.days} /></div>
      {!!mine.length && <><h2>Your openings</h2><div className="grid">{mine.map(({ c }) => <Card key={c.id} c={c} data={data} />)}</div></>}
    </>
  );
}

const WEEKS = 18;
/** One square a day, a column a week, darker for more lines. */
function Activity({ days }: { days: Record<string, number> }) {
  const end = new Date(), cells: { day: string; n: number; text: string }[] = [];
  end.setHours(12, 0, 0, 0);
  const start = new Date(end);
  start.setDate(end.getDate() - ((end.getDay() + 6) % 7) - (WEEKS - 1) * 7);
  for (const d = start; +d <= +end; d.setDate(d.getDate() + 1)) {
    const day = today(+d), n = days[day] ?? 0;
    cells.push({ day, n, text: `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}: ${n} ${n === 1 ? 'line' : 'lines'}` });
  }
  const active = cells.filter((c) => c.n).length;
  return <div className="activity"><div role="img" aria-label={`You practised on ${active} of the last ${cells.length} days`}>{cells.map((c) => <i key={c.day} title={c.text} className={`a${c.n === 0 ? 0 : c.n < 3 ? 1 : c.n < 7 ? 2 : 3}`} />)}</div><small>{active === 1 ? '1 day' : `${active} days`} of practice in the last {WEEKS} weeks</small></div>;
}

const DEMO = 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Nxd5 Nxf7'.split(' ');
function Welcome() {
  return (
    <>
      <section className="hero">
        <div>
          <h1>Learn the openings you actually play</h1>
          <p className="lead">Enter a chess.com username. Stockfish finds the opening moves that cost you points, and you get a course that fixes them.</p>
          <LinkChesscom button="Review my games" onLinked={() => go('/review?go=1')} />
          {cloudEnabled && <div className="or"><GoogleButton /><small>Sign in to keep your progress on every device. It is optional.</small></div>}
        </div>
        <a className="hero-board" href="#/train/italian?mode=learn&line=italian%2Ffried-liver-attack"><Diagram fen="r1bqkb1r/ppp2Npp/2n5/3np3/2B5/8/PPPP1PPP/RNBQK2R b KQkq - 0 6" side="white" /><span>Try a lesson: the Fried Liver Attack</span><small>{numbered(DEMO)}</small></a>
      </section>
      <div className="grid three">
        <a className="panel" href="#/courses"><h2>{lib.courses.length} courses</h2><p>Play every move yourself, with a note on the idea behind it.</p></a>
        <a className="panel" href="#/openings"><h2>{lib.openings.lines.length.toLocaleString()} named lines</h2><p>Any opening, from either side, down to the rarest gambit.</p></a>
        <a className="panel" href="#/puzzles"><h2>Opening puzzles</h2><p>Punish classic mistakes, then the ones from your own games.</p></a>
      </div>
    </>
  );
}

export function Create() {
  const [name, setName] = useState('');
  const [side, setSide] = useState<Side>('white');
  const [pgn, setPgn] = useState('');
  const [err, setErr] = useState('');
  return (
    <>
      <h1>Import a course</h1>
      <p className="lead">Paste PGN with variations and comments, such as a lichess study export. Each branch becomes a line you can learn.</p>
      <form className="panel stack" onSubmit={(e) => {
        e.preventDefault(); setErr('');
        try {
          const found = parsePgn(pgn);
          if (!found.length) throw new Error('No lines from the starting position were found in that PGN.');
          const id = `my-${hash(name + Date.now())}`;
          const seen = new Map<string, number>();
          setCustom(id, {
            id, name: name.trim(), side, level: 'Personal', style: 'Your own', first: '', blurb: 'Imported from PGN.', ideas: [], source: 'custom',
            lines: found.map((l) => {
              const base = openingOf(l.moves)?.name ?? l.chapter, n = (seen.get(base) ?? 0) + 1;
              seen.set(base, n);
              return { id: `${id}/${hash(l.moves.join(' '))}`, name: n > 1 ? `${base} (${n})` : base, chapter: l.chapter, moves: l.moves, notes: l.notes, puzzleFrom: null };
            }),
          });
          go(`/course/${id}`);
        } catch (x) { setErr((x as Error).message); }
      }}>
        <label>Course name<input required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>You play<select value={side} onChange={(e) => setSide(e.target.value as Side)}><option value="white">White</option><option value="black">Black</option></select></label>
        <label>PGN<textarea required rows={10} spellCheck={false} value={pgn} onChange={(e) => setPgn(e.target.value)} placeholder="1. e4 e5 2. Nf3 {Attacks e5.} Nc6 (2... d6 3. d4) 3. Bb5" /></label>
        <label className="file">Or open a file<input type="file" accept=".pgn,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setPgn(await f.text()); if (!name) setName(f.name.replace(/\.\w+$/, '')); } }} /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="primary">Create course</button>
      </form>
    </>
  );
}

export function Settings() {
  const data = useData();
  const { user } = useCloud();
  const linked = field('chesscom', data);
  const [msg, setMsg] = useState('');
  return (
    <>
      <h1>Settings</h1>
      <div className="panel stack"><h2>chess.com account</h2>
        <p>{linked ? `Linked to ${linked.username}. Reviews use this account's public games.` : 'Link a username once. Only public games are read, so no password is needed.'}</p>
        <LinkChesscom key={linked?.username} button={linked ? 'Change' : 'Link account'} onLinked={(u) => setMsg(`Linked to ${u}.`)} />
        {linked && <button onClick={() => setField('chesscom', null)}>Unlink</button>}</div>
      <div className="panel stack"><h2>Training</h2>
        <label>Lines per day<select value={field('dailyGoal', data)} onChange={(e) => setField('dailyGoal', +e.target.value)}>{[3, 5, 10, 15, 20].map((n) => <option key={n}>{n}</option>)}</select></label>
        <label>Appearance<select value={field('theme', data)} onChange={(e) => setField('theme', e.target.value as 'auto')}><option value="auto">Match my device</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
        <label className="check"><input type="checkbox" checked={field('sound', data)} onChange={(e) => setField('sound', e.target.checked)} />Sounds</label>
        <label className="check"><input type="checkbox" disabled={!field('sound', data)} checked={field('clicks', data)} onChange={(e) => setField('clicks', e.target.checked)} />Soft click on buttons and links</label></div>
      <div className="panel stack"><h2>Your progress</h2>
        <p>{user ? `Saved to ${user.email} and on this device.` : `Saved in this browser${cloudEnabled ? '. Sign in to keep it on every device.' : '. Download a backup to move it to another device.'}`}</p>
        {!user && <GoogleButton />}
        <div className="row"><button onClick={() => {
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([JSON.stringify(getData())], { type: 'application/json' }));
          a.download = `tabiya-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }}>Download backup</button>
          <label className="button">Restore backup<input className="hidden" type="file" accept="application/json" onChange={async (e) => {
            try { const d = JSON.parse(await e.target.files![0].text()); if (d.v !== 1 || typeof d.cards !== 'object') throw 0; mergeIn(d); setMsg('Backup restored.'); } catch { setMsg('That file is not a Tabiya backup.'); }
          }} /></label></div></div>
      {msg && <p className="info" role="status">{msg}</p>}
    </>
  );
}
