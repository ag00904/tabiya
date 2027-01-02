import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Board, type Shape } from '../Board';
import { loadNotes, numbered, openingOf, sideOfPly } from '../data';
import { explain } from '../explain';
import { clearSpot, openSpots, spotHit, spotMiss, useData, type Spot } from '../store';
import { noteFor } from '../Trainer';
import { sound } from '../sound';
import { Empty } from '../ui';
import { judge } from '../why';
import { resolveLine } from './Train';

const ROUND = 10;
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const either = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} or ${a.at(-1)}`);

/** The positions this person got wrong while training, wherever that was, without playing the whole line again. */
export function Trouble() {
  const data = useData();
  const [round, setRound] = useState<[string, Spot][] | null>(null);
  const spots = openSpots(data);
  if (round) return <Round spots={round} onDone={() => setRound(null)} />;
  if (!spots.length) return (
    <Empty title="No trouble spots"><p>When you get a move wrong in practice, that position is kept here. Find the move in two rounds and it goes away again.</p>
      <div className="row centre"><a className="button primary" href="#/courses">Practise a course</a></div></Empty>
  );
  return (
    <>
      <h1>Trouble spots</h1>
      <p className="lead">The exact positions you got wrong, one after the other, without the rest of the line. Find the move in two rounds and the position is cleared.</p>
      <div className="panel"><h2>{spots.length} {spots.length === 1 ? 'position' : 'positions'} to fix</h2>
        <p>{spots.length > ROUND ? `A round takes the ${ROUND} you miss most.` : 'One round covers all of them.'}</p>
        <button className="primary" onClick={() => setRound(spots.slice(0, ROUND))}>Start</button></div>
      <details className="panel"><summary><b>What you get wrong</b> <span className="muted">shows the answers</span></summary>
        <ul className="spots">{spots.map(([key, s]) => (
          <li key={key}><span><b>{openingOf(s.path)?.name ?? 'Starting moves'}</b><small>{numbered(s.path)}</small>
            <small>Missed {times(s.misses)}{Object.keys(s.tried).length ? `. You played ${either(Object.entries(s.tried).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => m))}` : ''}. Right is {either(s.want)}.</small></span>
            <button className="small" aria-label={`Remove ${numbered(s.path)}`} onClick={() => clearSpot(key)}>Remove</button></li>))}</ul></details>
    </>
  );
}

function Round({ spots, onDone }: { spots: [string, Spot][]; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [right, setRight] = useState(0);
  if (i >= spots.length) return (
    <Empty title={`${right} of ${spots.length} right first time`}><p>{right === spots.length ? 'Get them right in one more round and they are cleared for good.' : 'The ones you missed will be at the front of the next round.'}</p>
      <div className="row centre"><button className="primary" onClick={onDone}>Back to trouble spots</button><a className="button" href="#/">Home</a></div></Empty>
  );
  return <><nav className="crumbs"><a href="#/trouble" onClick={(e) => { e.preventDefault(); onDone(); }}>← Trouble spots</a><span>{i + 1} of {spots.length}</span></nav>
    <One key={spots[i][0]} id={spots[i][0]} spot={spots[i][1]} last={i + 1 === spots.length} onNext={(ok) => { if (ok) setRight(right + 1); setI(i + 1); }} /></>;
}

function One({ id, spot, last, onNext }: { id: string; spot: Spot; last: boolean; onNext: (ok: boolean) => void }) {
  const ply = spot.path.length, side = sideOfPly(ply);
  const start = useMemo(() => { const c = new Chess(); let m = null; for (const x of spot.path) m = c.move(x); return { fen: c.fen(), last: m && ([m.from, m.to] as [string, string]) }; }, [spot]);
  const [answer, setAnswer] = useState<string | null>(null);
  const [misses, setMisses] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'wrong' | 'info'; text: string } | null>(null);
  const [typed, setTyped] = useState('');
  const [, loaded] = useState(0);
  const alive = useRef(true);
  const home = spot.line ? resolveLine(spot.line) : null;
  useEffect(() => { alive.current = true; if (home) void loadNotes(home.course).then(() => alive.current && loaded(1)); return () => { alive.current = false; }; }, []);
  const end = useMemo(() => { if (!answer) return null; const c = new Chess(start.fen), m = c.move(answer); return { fen: c.fen(), last: [m.from, m.to] as [string, string] }; }, [answer]);
  const why = (san: string) => (home && home.line.moves[ply] === san && spot.path.every((m, k) => home.line.moves[k] === m) ? noteFor(home.line, ply) : explain(start.fen, san, spot.path.at(-1)));
  const accept = (san: string) => { setAnswer(san); setMsg(null); if (!misses) spotHit(id); };

  async function play(san: string) {
    if (answer || busy) return;
    if (spot.want.includes(san)) return accept(san);
    setBusy(true); setMsg({ kind: 'info', text: `Checking ${san}` });
    const v = await judge(start.fen, san, spot.want);
    if (!alive.current) return;
    setBusy(false);
    if (v?.fine) return accept(san);
    sound('wrong');
    if (!misses) spotMiss({ path: spot.path, want: spot.want, line: spot.line, tried: san });
    setMisses(misses + 1);
    setMsg({ kind: 'wrong', text: `${san} is not it. ${v?.text ?? ''}${misses ? ` The arrow shows ${spot.want[0]}.` : ' Try once more.'}` });
  }
  const shapes: Shape[] = !answer && misses > 1 ? [spot.want[0]].map((san) => { const m = new Chess(start.fen).move(san); return [m.from, m.to, 'green']; }) : [];
  const shown = end ?? start;
  const tried = Object.entries(spot.tried).sort((a, b) => b[1] - a[1])[0]?.[0];
  return (
    <div className="trainer">
      <div><Board fen={shown.fen} side={side} lastMove={shown.last} shapes={shapes} movable={answer || busy ? null : side} badge={end && { square: end.last[1], className: 'c-best', text: '✓' }} onMove={(san) => void play(san)} />
        <div className="board-foot"><span>{openingOf(spot.path)?.name ?? 'Starting moves'}</span></div></div>
      <section className="coach" aria-live="polite">
        <header className="free"><p>{numbered(spot.path) || 'Starting position'}</p><h1>{side === 'white' ? 'White' : 'Black'} to move</h1><p>You missed this {times(spot.misses)}.</p></header>
        {answer ? (
          <div className="finish"><h2>{misses ? `The move is ${answer}` : `Right, ${answer}`}</h2><p>{why(answer)}</p>
            {!spot.want.includes(answer) && <p>Your course plays {either(spot.want)} here, and this is just as good.</p>}
            {!misses && tried && <p className="muted">Last time you played {tried}.</p>}
            <div className="row"><button className="primary" autoFocus onClick={() => onNext(!misses)}>{last ? 'Finish' : 'Next'}</button>
              {home && <a className="button" href={`#/train/${encodeURIComponent(home.course.id)}?mode=learn&line=${encodeURIComponent(home.line.id)}`}>Learn the whole line</a>}</div></div>
        ) : (
          <>
            {msg ? <p className={msg.kind}>{msg.text}</p> : <div className="ask"><b>Find the move</b><p>Take a moment to remember why, too.</p></div>}
            <form className="type-move" onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              let san = '';
              try { san = new Chess(start.fen).move(typed.trim()).san; } catch { setMsg({ kind: 'info', text: `"${typed}" is not a legal move here. Use notation such as Nf3 or O-O.` }); }
              if (san) { void play(san); setTyped(''); }
            }}><input aria-label="Type a move" placeholder="Or type a move, e.g. Nf3" value={typed} onChange={(e) => setTyped(e.target.value)} /></form>
          </>
        )}
      </section>
    </div>
  );
}
