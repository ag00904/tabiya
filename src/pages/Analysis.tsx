import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Board, type Shape } from '../Board';
import { bookMoves, numbered, openingOf } from '../data';
import { Engine, formatEval, winPct, type Eval } from '../engine';
import { hash } from '../chesslib.mjs';
import { uciToSan } from '../review';
import { getData, setCustom } from '../store';
import { MoveList } from '../Trainer';
import { sound } from '../ui';
import type { Course, Side } from '../types';

export function Analysis({ query }: { query: URLSearchParams }) {
  const [moves, setMoves] = useState<string[]>(() => {
    const c = new Chess(), out: string[] = [];
    for (const m of (query.get('moves') ?? '').split(',').filter(Boolean)) { try { out.push(c.move(m).san); } catch { break; } }
    return out;
  });
  const [at, setAt] = useState(moves.length);
  const [side, setSide] = useState<Side>(query.get('side') === 'black' ? 'black' : 'white');
  const [on, setOn] = useState(true);
  const [vs, setVs] = useState(false);
  const [lines, setLines] = useState<Eval[]>([]);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');
  const engine = useRef<Engine | null>(null);

  const pos = useMemo(() => {
    const c = new Chess(); let last: [string, string] | null = null;
    for (const m of moves.slice(0, at)) { const x = c.move(m); last = [x.from, x.to]; }
    return { fen: c.fen(), last, turn: (c.turn() === 'w' ? 'white' : 'black') as Side, over: c.isGameOver() ? (c.isCheckmate() ? 'Checkmate' : 'Draw') : '' };
  }, [moves, at]);
  const name = useMemo(() => openingOf(moves.slice(0, at)), [moves, at]);
  const book = useMemo(() => bookMoves(pos.fen), [pos.fen]);
  const engineTurn = vs && pos.turn !== side && at === moves.length;

  useEffect(() => { try { engine.current = new Engine(1); } catch (e) { setErr((e as Error).message); } return () => engine.current?.destroy(); }, []);
  useEffect(() => {
    setLines([]);
    const e = engine.current;
    if (!e || pos.over || !(on || engineTurn)) return;
    let live = true;
    const fail = (x: Error) => { if (live && x.message !== 'Stopped') setErr(x.message); };
    if (engineTurn) e.evaluate(pos.fen, 11).then((r) => { const s = live && r[0] && uciToSan(pos.fen, r[0].pv, 1)[0]; if (s) play(s); }).catch(fail);
    else e.evaluate(pos.fen, 20, 3, (r) => live && setLines(r)).catch(fail);
    return () => { live = false; e.stop(); };
  }, [pos.fen, on, engineTurn]);

  function play(san: string) {
    sound('move'); setSaved('');
    if (moves[at] === san) { setAt(at + 1); return; }
    setMoves([...moves.slice(0, at), san]); setAt(at + 1);
  }
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') setAt((a) => Math.max(0, a - 1));
      if (e.key === 'ArrowRight') setAt((a) => Math.min(moves.length, a + 1));
    };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, [moves.length]);

  function save() {
    const id = `my-${side}`, line = moves.slice(0, at);
    const old = getData().customs[id]?.value;
    const course: Course = old ?? { id, name: `My ${side === 'white' ? 'White' : 'Black'} repertoire`, side, level: 'Personal', style: 'Your own', first: '', blurb: 'Lines you saved from the analysis board.', ideas: [], lines: [], source: 'custom' };
    const lid = `${id}/${hash(line.join(' '))}`;
    if (!course.lines.some((l) => l.id === lid)) setCustom(id, { ...course, lines: [...course.lines, { id: lid, name: name?.name ?? numbered(line.slice(0, 6)), chapter: 'Saved lines', moves: line, notes: {}, puzzleFrom: null }] });
    setSaved(id);
  }
  const top = lines[0];
  const shapes: Shape[] = on && !vs && top?.pv[0] ? [[top.pv[0].slice(0, 2), top.pv[0].slice(2, 4), 'blue']] : [];
  const white = top ? winPct(top.cp) : 50;
  return (
    <div className="trainer">
      <div>
        <div className="with-bar">
          <div className={`evalbar ${side}`} role="img" aria-label={top ? `Evaluation ${formatEval(top)}` : 'No evaluation'}><i style={{ height: `${white}%` }} /></div>
          <Board fen={pos.fen} side={side} movable={vs ? side : 'both'} lastMove={pos.last} shapes={shapes} onMove={play} />
        </div>
        <div className="board-foot"><span>{name ? <><b>{name.eco}</b> {name.name}</> : 'Starting position'}</span>
          <span className="nav-moves"><button aria-label="Previous move" disabled={!at} onClick={() => setAt(at - 1)}>←</button><button aria-label="Next move" disabled={at >= moves.length} onClick={() => setAt(at + 1)}>→</button></span></div>
      </div>
      <section className="coach">
        <header><h1>Analysis board</h1></header>
        <div className="row">
          <button onClick={() => setSide(side === 'white' ? 'black' : 'white')}>Flip board</button>
          <button aria-pressed={on} onClick={() => setOn(!on)}>Engine {on ? 'on' : 'off'}</button>
          <button aria-pressed={vs} onClick={() => setVs(!vs)}>{vs ? 'Stop playing' : 'Play from here'}</button>
          <button onClick={() => { setMoves([]); setAt(0); setSaved(''); }}>Reset</button>
        </div>
        {err && <p className="error">{err}</p>}
        {pos.over && <p className="info">{pos.over}.</p>}
        {vs && !pos.over && <p className="info">{engineTurn ? 'Stockfish is thinking.' : `You are ${side === 'white' ? 'White' : 'Black'}. Your move.`}</p>}
        {on && !vs && !pos.over && <ul className="engine-lines">{lines.length ? lines.filter(Boolean).map((l, i) => <li key={i}><b>{formatEval(l)}</b> {numbered(uciToSan(pos.fen, l.pv, 7), at)}</li>) : <li>Stockfish is thinking.</li>}{top && <li className="muted">Depth {top.depth}</li>}</ul>}
        <h2>Named moves from here</h2>
        {book.length ? <ul className="book">{book.map((b) => <li key={b.san}><button onClick={() => play(b.san)}><b>{b.san}</b><span>{b.name ?? 'Leads to a named line'}</span></button></li>)}</ul> : <p className="muted">No named opening continues from this position.</p>}
        <MoveList moves={moves} at={at} onPick={setAt} />
        {at >= 2 && <div className="row"><button onClick={save}>Save line to my {side === 'white' ? 'White' : 'Black'} repertoire</button>{saved && <a href={`#/course/${saved}`}>Saved. Open it</a>}</div>}
      </section>
    </div>
  );
}
