import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Board, type Shape } from './Board';
import { fenAfter, numbered, often, openingOf, sideOfPly } from './data';
import { explain } from './explain';
import { dueAt, getData, recordReview, spotMiss } from './store';
import { sound } from './sound';
import { whyNot } from './why';
import type { Course, Line, Side } from './types';

export type Mode = 'learn' | 'practice' | 'drill';

/** The side the student plays. Lines that start from a mistake are played by whoever has to find the move. */
export const sideFor = (course: Course, line: Line): Side =>
  course.source === 'leaks' && line.puzzleFrom !== null ? sideOfPly(line.puzzleFrom) : course.side;

export function noteFor(line: Line, ply: number): string {
  if (line.notes[ply]) return line.notes[ply];
  const before = line.moves.slice(0, ply);
  return explain(fenAfter(before), line.moves[ply], before.at(-1));
}

interface Props {
  course: Course;
  line: Line;
  mode: Mode;
  /** Start from the puzzle position and give no explanations until it is solved. */
  puzzle?: boolean;
  /** Moves the student already knows from other lines. They are replayed quickly in learn mode. */
  skip?: number;
  onDone: (misses: number) => void;
  onNext?: () => void;
  nextLabel?: string;
}

export function LineTrainer({ course, line: initial, mode, puzzle, skip = 0, onDone, onNext, nextLabel = 'Next line' }: Props) {
  const [line, setLine] = useState(initial);
  const [phase, setPhase] = useState<'learn' | 'recall'>(mode === 'learn' ? 'learn' : 'recall');
  const start = line.puzzleFrom !== null && (puzzle || course.source === 'leaks') ? line.puzzleFrom : 0;
  const [ply, setPly] = useState(start);
  const resume = Math.max(start, phase === 'learn' ? skip : mode === 'learn' ? skip - 4 : 0);
  // Puzzles stop once the point is made.
  const end = puzzle ? Math.min(line.moves.length, start + 5) : line.moves.length;
  const [view, setView] = useState<number | null>(null);
  const [misses, setMisses] = useState(0);
  const [tries, setTries] = useState(0);
  const [msg, setMsg] = useState<{ kind: 'wrong' | 'info'; text: string } | null>(null);
  const [typed, setTyped] = useState('');
  const recorded = useRef(false);
  const [why, setWhy] = useState<string | null>(null);
  const plyNow = useRef(ply);
  plyNow.current = ply;
  useEffect(() => setWhy(null), [ply]);
  const [hint, setHint] = useState(false);
  useEffect(() => setHint(false), [ply]);

  const side = sideFor(course, line);
  const done = ply >= end;
  const replay = !done && ply < resume;
  const mine = !done && !replay && sideOfPly(ply) === side;
  const shown = view ?? ply;
  const fens = useMemo(() => {
    const c = new Chess(), f = [c.fen()], last: ([string, string] | null)[] = [null];
    for (const m of line.moves) { const x = c.move(m); f.push(c.fen()); last.push([x.from, x.to]); }
    return { f, last };
  }, [line]);
  const total = line.moves.filter((_, i) => i >= resume && i < end && sideOfPly(i) === side).length;
  const found = line.moves.filter((_, i) => i >= resume && i < ply && sideOfPly(i) === side).length;

  // The opponent answers on its own.
  useEffect(() => {
    if (done || mine) return;
    const t = setTimeout(() => setPly((p) => p + 1), replay ? 130 : ply === start ? 450 : phase === 'learn' ? 700 : 420);
    return () => clearTimeout(t);
  }, [ply, done, mine, phase, start, replay]);

  useEffect(() => {
    if (!done || phase !== 'recall' || recorded.current) return;
    recorded.current = true;
    sound('done', 0.16);
    if (mode !== 'drill') recordReview(line.id, misses);
    onDone(misses);
  }, [done, phase]);

  const restart = (p: 'learn' | 'recall') => { setPhase(p); setPly(start); setWhy(null); setMisses(0); setTries(0); setMsg(null); setView(null); recorded.current = false; };

  function play(san: string): 'wrong' | void {
    if (!mine || view !== null) return;
    const want = line.moves[ply];
    if (san === want) { setPly(ply + 1); setTries(0); setMsg(null); return; }
    const so = line.moves.slice(0, ply).join(' ');
    const other = course.lines.find((l) => l.moves[ply] === san && l.moves.slice(0, ply).join(' ') === so);
    if (other && mode === 'drill') { setLine(other); setPly(ply + 1); setTries(0); setMsg(null); return; }
    if (other) { setMsg({ kind: 'info', text: `${san} is also in this course (${other.name}). This line continues with a different move.` }); return; }
    sound('wrong');
    const at = ply;
    const counts = phase === 'recall' && !puzzle && course.source !== 'leaks', miss = () => { if (counts && !tries) spotMiss({ path: line.moves.slice(0, at), want: [want], line: line.id, tried: san }); };
    void whyNot(fens.f[ply], san, want).then((why) => {
      // A move as good as the one in the line is no slip.
      const fine = !!why?.fine && phase === 'recall' && !puzzle;
      if (!fine) miss(); else if (!recorded.current) setMisses((m) => Math.max(0, m - 1));
      if (!why || plyNow.current !== at) return;
      if (fine) { setTries((t) => Math.max(0, t - 1)); setMsg({ kind: 'info', text: why.text }); } else setWhy(why.text);
    });
    setWhy(null);
    if (phase === 'learn') { setMsg({ kind: 'wrong', text: `${san} is not the move here. The arrow shows ${want}.` }); return 'wrong'; }
    setMisses(misses + 1); setTries(tries + 1);
    setMsg({ kind: 'wrong', text: tries === 0 ? `${san} is not it. Try once more.` : `The move is ${want}. ${noteFor(line, ply)}` });
    return 'wrong';
  }
  function reveal() {
    if (!tries && !puzzle && course.source !== 'leaks') spotMiss({ path: line.moves.slice(0, ply), want: [line.moves[ply]], line: line.id });
    setMisses(misses + 1); setTries(2); setMsg({ kind: 'wrong', text: `The move is ${line.moves[ply]}. ${noteFor(line, ply)}` }); }

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') setView((v) => Math.max(0, (v ?? ply) - 1));
      if (e.key === 'ArrowRight') setView((v) => (v === null || v + 1 >= ply ? null : v + 1));
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [ply]);

  const next = mine ? new Chess(fens.f[ply]).move(line.moves[ply]) : null;
  const shapes: Shape[] = !next || view !== null ? [] : phase === 'learn' || tries >= 2 ? [[next.from, next.to, 'green']] : hint ? [[next.from, null, 'blue']] : [];
  const lastPly = shown - 1;
  const hideNotes = puzzle && !done;
  // The last move, plus the student's own move before it, so both ideas can be read together.
  const notesAt = lastPly < 0 ? [] : view === null && !done && lastPly > resume && sideOfPly(lastPly) !== side ? [lastPly - 1, lastPly] : [lastPly];
  const name = useMemo(() => openingOf(line.moves.slice(0, shown)), [line, shown]);
  const card = getData().cards[line.id];

  return (
    <div className="trainer">
      <div>
        <Board fen={fens.f[shown]} side={side} movable={mine && view === null ? side : null} lastMove={fens.last[shown]} shapes={shapes} onMove={play} quiet={replay} />
        <div className="board-foot">
          <span>{name ? <><b>{name.eco}</b> {name.name}</> : 'Starting position'}</span>
          <span className="nav-moves">
            <button aria-label="Previous move" disabled={shown === 0} onClick={() => setView(shown - 1)}>←</button>
            <button aria-label="Next move" disabled={view === null} onClick={() => setView(view! + 1 >= ply ? null : view! + 1)}>→</button>
          </span>
        </div>
      </div>

      <section className="coach" aria-live="polite">
        <header>
          <p>{puzzle ? 'Puzzle' : phase === 'learn' ? 'Learning' : mode === 'drill' ? 'Drill' : 'From memory'} as {side === 'white' ? 'White' : 'Black'}{line.parent && !puzzle ? `, ${course.lines.find((l) => l.id === line.parent)?.name ?? line.chapter}` : ''}{often(line) && !puzzle ? `. Comes up in ${often(line)}` : ''}</p>
          <h1>{puzzle && !done ? 'Find the best continuation' : line.name}</h1>
          <div className="pips" aria-label={`${found} of ${total} moves played`}>{Array.from({ length: total }, (_, i) => <i key={i} className={i < found ? 'on' : i === found && !done ? 'now' : ''} />)}</div>
        </header>

        {replay && <p className="info">Moves you already know. New ones start at move {Math.floor(resume / 2) + 1}.</p>}
        {!hideNotes && !replay && notesAt.map((p) => (
          <div className="note" key={p}><b>{numbered([line.moves[p]], p)}</b> <span>{sideOfPly(p) === side ? 'your move' : 'their move'}</span><p>{noteFor(line, p)}</p></div>
        ))}
        {view !== null && <button onClick={() => setView(null)}>Back to the current move</button>}

        {!done && mine && view === null && (
          <>
            {phase === 'learn' ? (
              <div className="ask"><b>Your move: {line.moves[ply]}</b><p>{noteFor(line, ply)}</p></div>
            ) : !msg && <div className="ask"><b>{side === 'white' ? 'White' : 'Black'} to move</b><p>{puzzle ? 'Your opponent just slipped. Punish it.' : lastPly >= 0 ? 'What do you play, and why?' : 'Start the line.'}</p></div>}
            {msg && <p className={msg.kind}>{msg.text}{why && <><br />{why}</>}</p>}
            <form className="type-move" onSubmit={(e) => {
              e.preventDefault();
              try { play(new Chess(fens.f[ply]).move(typed.trim()).san); setTyped(''); } catch { setMsg({ kind: 'info', text: `"${typed}" is not a legal move here. Use notation such as Nf3 or O-O.` }); }
            }}>
              <input aria-label="Type a move" placeholder="Or type a move, e.g. Nf3" value={typed} onChange={(e) => setTyped(e.target.value)} />
              {phase === 'recall' && tries < 2 && (hint ? <button type="button" onClick={reveal}>Show move</button> : <button type="button" onClick={() => { setHint(true); setMisses(misses + 1); }}>Hint</button>)}
            </form>
          </>
        )}

        {done && !puzzle && line.end && <div className="note end"><b>Where this leaves you</b><p>{line.end}</p></div>}

        {done && phase === 'learn' && (
          <div className="finish"><h2>Now play it from memory</h2><p>Same line, no arrows. This is the step that makes it stick.</p>
            <div className="row"><button className="primary" autoFocus onClick={() => restart('recall')}>Test me</button><button onClick={() => restart('learn')}>Go through it again</button></div>
          </div>
        )}
        {done && phase === 'recall' && (
          <div className="finish">
            <h2>{misses === 0 ? 'Clean run' : misses === 1 ? 'One slip' : `${misses} slips`}</h2>
            <p>{mode === 'drill' ? 'Drills do not change your review schedule.' : card ? `You will see this line again ${when(dueAt(card))}.` : ''}</p>
            <div className="row">
              {onNext && <button className="primary" autoFocus onClick={onNext}>{nextLabel}</button>}
              <button onClick={() => restart('recall')}>Repeat</button>
              <a className="button" href={`#/analysis?moves=${line.moves.slice(0, ply).join(',')}&side=${side}`}>Analyse</a>
            </div>
          </div>
        )}

        <MoveList moves={line.moves.slice(0, phase === 'recall' ? ply : end)} at={shown} limit={ply} onPick={(i) => setView(i >= ply ? null : i)} />
      </section>
    </div>
  );
}

export const when = (t: number) => {
  const d = Math.round((new Date(t).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return d <= 0 ? 'today' : d === 1 ? 'tomorrow' : d < 60 ? `in ${d} days` : `in ${Math.round(d / 30)} months`;
};

export function MoveList({ moves, at, limit = Infinity, onPick }: { moves: string[]; at: number; limit?: number; onPick: (ply: number) => void }) {
  if (!moves.length) return null;
  return (
    <ol className="moves" aria-label="Moves">
      {Array.from({ length: Math.ceil(moves.length / 2) }, (_, i) => (
        <li key={i}><span>{i + 1}.</span>
          {[2 * i, 2 * i + 1].map((p) => moves[p] && (
            <button key={p} className={p + 1 === at ? 'at' : p >= limit ? 'ahead' : ''} disabled={p >= limit} onClick={() => onPick(p + 1)}>{moves[p]}</button>
          ))}
        </li>
      ))}
    </ol>
  );
}
