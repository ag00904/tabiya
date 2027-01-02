import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Board } from './Board';
import { posKey } from './chesslib.mjs';
import { loadPopular, numbered, openingOf, sideOfPly } from './data';
import { Engine } from './engine';
import { fallible, gamePgn, humanReply, LEVELS, materialLead, type Level } from './play.mjs';
import { addResult, field, resultsOf, today, useData } from './store';
import { standing } from './tactics.mjs';
import { buildTree, movesAt } from './tree.mjs';
import { MoveList } from './Trainer';
import { sound } from './sound';
import { go } from './ui';
import type { Course } from './types';

/** The opening counts as over here, and its outcome is judged at this half-move. */
const OPENING = 24;
const KEY = 'tabiya-play';
interface Saved { course: string; level: Level; path: string[]; helped: boolean; over: boolean; pgn?: string; side?: string }
export const savedGame = (): Saved | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
const save = (s: Saved | null) => { try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch { /* storage blocked */ } };

/** A whole game from an opening. The opponent plays what people play, then a Stockfish that makes mistakes. */
export function Play({ course }: { course: Course }) {
  const old = useRef(savedGame());
  const first = useMemo(() => course.first.split(' ').filter((t) => t && !/^\d/.test(t)), [course]);
  const kept = old.current?.course === course.id && !old.current.over && old.current.path.length > first.length + 1 ? old.current : null;
  const [level, setLevel] = useState<Level>(old.current?.level ?? 'medium');
  const [game, setGame] = useState<{ n: number; path: string[]; helped: boolean } | null>(null);
  const r = resultsOf(course.id, useData());
  if (game) return <Game key={game.n} course={course} level={level} from={game.path} base={first.length} wasHelped={game.helped} onNew={() => { old.current = null; setGame(null); }} onAgain={() => setGame({ n: game.n + 1, path: first, helped: false })} />;
  return (
    <div className="trainer">
      <Start path={first} side={course.side} />
      <section className="coach">
        <header className="free"><p>Play as {course.side === 'white' ? 'White' : 'Black'}</p><h1>{course.name}</h1></header>
        <div className="finish">
          <h2>Play a whole game</h2>
          <p>Your opponent answers with the moves people really play in this opening. When the game leaves known ground, Stockfish takes over at the level you pick. At the end you see how your opening went.</p>
          <div className="seg" role="group" aria-label="Opponent">{(Object.keys(LEVELS) as Level[]).map((l) => <button key={l} aria-pressed={level === l} onClick={() => setLevel(l)}>{LEVELS[l].name}</button>)}</div>
          <div className="row">
            <button className="primary" onClick={() => setGame({ n: 1, path: first, helped: false })}>Start the game</button>
            {kept && <button onClick={() => { setLevel(kept.level); setGame({ n: 1, path: kept.path, helped: kept.helped }); }}>Go on with your last game</button>}
          </div>
        </div>
        {r.win + r.draw + r.loss > 0 && <div className="figures"><div><b>{r.win}</b><span>won</span></div><div><b>{r.draw}</b><span>drawn</span></div><div><b>{r.loss}</b><span>lost</span></div></div>}
      </section>
    </div>
  );
}

function replay(path: string[]) {
  const c = new Chess(), steps: { fen: string; last: [string, string] | null }[] = [{ fen: c.fen(), last: null }];
  for (const m of path) { const x = c.move(m); steps.push({ fen: c.fen(), last: [x.from, x.to] }); }
  return { c, steps };
}
function Start({ path, side }: { path: string[]; side: Course['side'] }) {
  const s = useMemo(() => replay(path).steps.at(-1)!, [path]);
  return <div><Board fen={s.fen} side={side} lastMove={s.last} /><div className="board-foot"><span>{path.length ? numbered(path) : 'Starting position'}</span></div></div>;
}

function Game({ course, level, from, base, wasHelped, onNew, onAgain }: { course: Course; level: Level; from: string[]; base: number; wasHelped: boolean; onNew: () => void; onAgain: () => void }) {
  const side = course.side, me = side === 'white' ? 1 : -1;
  const [path, setPath] = useState(from);
  const [view, setView] = useState<number | null>(null);
  const [stopped, setStopped] = useState(false);
  const [helped, setHelped] = useState(wasHelped);
  const [share, setShare] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const [worth, setWorth] = useState<{ opening: number | null; now: number | null } | null>(null);
  const engine = useRef<Engine | null>(null);
  const counted = useRef(false);
  const popular = useRef<Promise<Record<string, Record<string, number>>>>(null);
  useEffect(() => {
    try { engine.current = new Engine(1); } catch (e) { setErr((e as Error).message); }
    return () => { engine.current?.destroy(); engine.current = null; };
  }, []);

  const ply = path.length;
  const { c, steps } = useMemo(() => replay(path), [path]);
  const mate = c.isCheckmate(), over = c.isGameOver(), done = over || stopped;
  const mine = !done && sideOfPly(ply) === side;
  const won = mate && sideOfPly(ply) !== side;
  const result = !over ? '*' : !mate ? '1/2-1/2' : won === (side === 'white') ? '1-0' : '0-1';
  const pgn = () => {
    const you = (field('chesscom')?.username ?? 'You').replace(/["\\]/g, ''), other = `${LEVELS[level].name} opponent`;
    return gamePgn(path, { white: side === 'white' ? you : other, black: side === 'black' ? you : other, result, date: today(), event: `Practice game: ${course.name}` });
  };
  useEffect(() => { save({ course: course.id, level, path, helped, over: done, ...(done ? { pgn: pgn(), side } : {}) }); }, [path, helped, done]);

  useEffect(() => {
    if (done || mine) return;
    let gone = false;
    const begun = performance.now();
    void (async () => {
      const fen = steps[ply].fen;
      const people = humanReply((await (popular.current ??= loadPopular()))[posKey(fen)]);
      let san = people?.san;
      if (!san) {
        const l = LEVELS[level];
        try {
          const uci = fallible(await engine.current!.evaluate(fen, l.depth, l.lines), side === 'white' ? -1 : 1, level);
          if (uci) san = new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
        } catch (e) { if (!gone) setErr((e as Error).message); }
      }
      if (gone || !san) return;
      setTimeout(() => { if (!gone) { setShare(people ? people.share : null); setPath([...path, san]); } }, Math.max(0, 600 - (performance.now() - begun)));
    })();
    return () => { gone = true; };
  }, [path, done]);

  // The verdict: what the opening was worth, and the position the game stopped in.
  useEffect(() => {
    if (!done) return;
    sound('done', 0.16);
    if (over && !helped && !counted.current) { counted.current = true; addResult(course.id, !mate ? 'draw' : won ? 'win' : 'loss'); }
    let gone = false;
    const look = async (i: number) => { try { return ((await engine.current!.evaluate(steps[i].fen, 14))[0]?.cp ?? 0) * me; } catch { return null; } };
    void (async () => {
      const opening = ply > base ? await look(Math.min(OPENING, over ? ply - 1 : ply)) : null, now = over ? null : ply <= OPENING ? opening : await look(ply);
      if (!gone) setWorth({ opening, now });
    })();
    return () => { gone = true; };
  }, [done]);

  const story = useMemo(() => {
    if (!done) return null;
    const tree = buildTree(course.lines);
    let known = 0;
    for (let i = base; i < ply; i++) {
      const moves = movesAt(tree, steps[i].fen), own = sideOfPly(i) === side;
      if (!moves.length) return { known, text: 'You reached the end of a line of this course. That is the whole opening, played right.' };
      if (moves.some((m) => m.san === path[i])) { if (own) known++; continue; }
      return own ? { known, at: i, text: `You left the course with ${numbered([path[i]], i)}. It plays ${numbered([moves[0].san], i)} there.` }
        : { known, at: i, text: `Your opponent left the course with ${numbered([path[i]], i)}, so you were on your own from there.` };
    }
    return { known, text: 'You were still in the course when the game stopped.' };
  }, [done]);

  const back = () => {
    // Undo down to the student's last own move, also while the opponent is thinking.
    let n = ply - 1;
    while (n > base && sideOfPly(n) !== side) n--;
    if (n < base || sideOfPly(n) !== side) return;
    setHelped(true); setView(null); setShare(null); setPath(path.slice(0, n));
  };
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
      if (e.key === 'ArrowLeft') setView((v) => Math.max(0, (v ?? ply) - 1));
      if (e.key === 'ArrowRight') setView((v) => (v === null || v + 1 >= ply ? null : v + 1));
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [ply]);

  const at = view ?? ply, name = useMemo(() => openingOf(path.slice(0, at)), [path, at]);
  const lead = materialLead(steps[at].fen) * me;
  const move = (san: string) => { setShare(null); setTyped(''); setNote(''); setPath([...path, san]); };
  const played = path.some((_, i) => i >= base && sideOfPly(i) === side);
  return (
    <div className="trainer">
      <div>
        <Board fen={steps[at].fen} side={side} movable={mine && view === null ? side : null} lastMove={steps[at].last} onMove={move} />
        <div className="board-foot">
          <span>{name ? <><b>{name.eco}</b> {name.name}</> : 'Starting position'}{lead !== 0 && <small> {lead > 0 ? `You are ${lead} up` : `You are ${-lead} down`} in material</small>}</span>
          <span className="nav-moves">
            <button aria-label="Previous move" disabled={at === 0} onClick={() => setView(at - 1)}>←</button>
            <button aria-label="Next move" disabled={view === null} onClick={() => setView(view! + 1 >= ply ? null : view! + 1)}>→</button>
          </span>
        </div>
      </div>
      <section className="coach" aria-live="polite">
        <header className="free"><p>{LEVELS[level].name} opponent, you are {side === 'white' ? 'White' : 'Black'}</p><h1>{course.name}</h1></header>
        {err && <p className="error" role="alert">{err}</p>}
        {done ? (
          <>
            <div className="finish">
              <h2>{!over ? 'Game stopped' : !mate ? 'Draw' : won ? 'You won by checkmate' : 'You were checkmated'}</h2>
              {worth?.now != null && <p>You are {standing(worth.now)} in the final position.</p>}
              {over && helped && <p>You took moves back, so this game is not added to your record.</p>}
              <div className="row">
                <button className="primary" onClick={onAgain}>Play again</button>
                {played && <button onClick={() => go('/game?from=play')}>Review this game</button>}
                <button onClick={onNew}>Change opponent</button>
              </div>
            </div>
            {story && played && <div className="note"><b>Your opening</b>
              <p>{story.known ? `You found ${story.known} ${story.known === 1 ? 'move' : 'moves'} of the course${story.known === 1 ? '' : ' in a row'}. ` : ''}{story.text}</p>
              {story.at !== undefined && <button className="small" onClick={() => setView(story.at!)}>Show that position</button>}
              <p>{!worth ? 'Stockfish is judging the opening.' : worth.opening === null ? '' : `After ${Math.ceil(Math.min(OPENING, over ? ply - 1 : ply) / 2)} moves you were ${standing(worth.opening)}.`}</p></div>}
          </>
        ) : (
          <>
            <div className="ask"><b>{mine ? c.inCheck() ? 'You are in check' : 'Your move' : 'Your opponent is thinking'}</b>
              <p>{share !== null && mine ? `${path[ply - 1]} is played in ${share < 0.01 ? 'fewer than 1' : Math.round(share * 100)}% of games from that position.` : mine ? 'No hints here. Play it like a real game.' : ''}</p></div>
            {note && <p className="info">{note}</p>}
            <form className="type-move" onSubmit={(e) => {
              e.preventDefault();
              if (!mine || !typed.trim()) return;
              let san = '';
              try { san = new Chess(steps[ply].fen).move(typed.trim()).san; } catch { setNote(`"${typed}" is not a legal move here. Use notation such as Nf3 or O-O.`); }
              if (san) { setView(null); move(san); }
            }}><input aria-label="Type a move" placeholder="Or type a move, e.g. Nf3" value={typed} onChange={(e) => setTyped(e.target.value)} /></form>
            <div className="row"><button disabled={!played} onClick={back}>Take back</button><button onClick={() => { setView(null); setStopped(true); }}>Stop and get the verdict</button></div>
          </>
        )}
        {view !== null && <button onClick={() => setView(null)}>Back to the current move</button>}
        <MoveList moves={path} at={at} limit={Infinity} onPick={(i) => setView(i >= ply ? null : i)} />
      </section>
    </div>
  );
}
