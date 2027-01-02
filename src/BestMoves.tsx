import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Board, type Shape } from './Board';
import { fenAfter, namedLines, numbered, openingOf, sideOfPly } from './data';
import { MoveList, noteFor } from './Trainer';
import { sound } from './sound';
import { explain } from './explain';
import { buildTree, knownMoves, pickReply, useOf, type TreeMove } from './tree.mjs';
import { epd } from './chesslib.mjs';
import { goodOf, judge } from './why';
import type { Course, Line } from './types';

const sentences = (t: string) => t.split(/(?<=[^.\s][.!?])\s+/);
/** Notes often go on to name the next move, which would answer the next question. */
const withoutNext = (t: string) => sentences(t).filter((x) => !/\bnext\b/i.test(x)).join(' ');
/** The notes come from a much deeper search than the one in the browser, so a mistake they report is one. */
const fault = (t: string) => t.match(/It is a mistake[^]*$/)?.[0] ?? '';
const brief = (t: string) => sentences(t)[0];
const list = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} or ${a.at(-1)}`);

interface Tried { san: string; verdict: 'asking' | 'bad' | 'fine' }
interface Slip { ply: number; tried: string; good: string[]; text: string }

/**
 * Practice against the whole course at once. The line stays unnamed until the end, the opponent picks any reply it knows,
 * and every good move that one of the lines plays from the position is right.
 */
export function BestMoves({ course }: { course: Course }) {
  const tree = useMemo(() => buildTree(course.lines), [course]);
  const more = useMemo(() => namedLines(course), [course]);
  const met = useRef(new Map<string, number>());
  const [round, setRound] = useState(0);
  return <Round key={round} course={course} tree={tree} more={more.lines} notes={more.notes} met={met.current} onAgain={() => setRound(round + 1)} />;
}

function Round({ course, tree, more, notes: ready, met, onAgain }: { course: Course; tree: ReturnType<typeof buildTree>; more: Line[]; notes: Promise<unknown>; met: Map<string, number>; onAgain: () => void }) {
  const side = course.side;
  const [path, setPath] = useState<string[]>([]);
  const [view, setView] = useState<number | null>(null);
  const [tried, setTried] = useState<Tried | null>(null);
  const [msg, setMsg] = useState<{ kind: 'wrong' | 'info'; text: string } | null>(null);
  const [help, setHelp] = useState(0); // 1: which pieces, 2: the moves
  const [slips, setSlips] = useState<Record<number, Slip>>({});
  const [typed, setTyped] = useState('');
  const [good, setGood] = useState<Record<string, string[]>>({}); // by position
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const ply = path.length;
  const steps = useMemo(() => {
    const c = new Chess(), out: { fen: string; last: [string, string] | null }[] = [{ fen: c.fen(), last: null }];
    for (const m of path) { const x = c.move(m); out.push({ fen: c.fen(), last: [x.from, x.to] }); }
    return out;
  }, [path]);
  const fen = steps[ply].fen;
  const known = useMemo(() => knownMoves(tree, more, path, fen), [tree, more, fen]);
  const options = [...known.own, ...known.more, ...known.back];
  const done = !known.own.length && (!options.length || !!tree.get(epd(fen))?.ends.length);
  const mine = !done && sideOfPly(ply) === side;

  // Written courses only teach checked moves. The catalogue also names mistakes, so those are weighed first.
  const names = (a: TreeMove[]) => a.map((m) => m.san);
  const sure = course.source === 'catalogue' ? [] : names(known.own), unsure = names(options).filter((m) => !sure.includes(m));
  const asked = useRef<{ key: string; moves: Promise<string[]> } | null>(null);
  const goodMoves = () => {
    if (asked.current?.key !== fen) asked.current = { key: fen, moves: ready.then(() => {
      const fair = unsure.filter((m) => !fault(noteAt(ply, m)));
      return goodOf(fen, sure, sure.length || fair.length ? fair : unsure);
    }) };
    return asked.current.moves;
  };
  useEffect(() => { if (mine) void goodMoves().then((moves) => alive.current && setGood((g) => ({ ...g, [fen]: moves }))); }, [fen, mine]);
  const right = good[fen] ?? null;

  useEffect(() => {
    if (done || mine) return;
    const t = setTimeout(() => {
      const key = epd(fen), m = pickReply(known.own.length ? known.own : options, (san) => met.get(`${key} ${san}`) ?? 0);
      met.set(`${key} ${m.san}`, (met.get(`${key} ${m.san}`) ?? 0) + 1);
      setPath([...path, m.san]);
    }, ply ? 750 : 450);
    return () => clearTimeout(t);
  }, [fen, done, mine]);
  useEffect(() => { if (done && ply) sound('done', 0.16); }, [done]);

  const noteAt = (p: number, san = path[p]) => {
    const before = path.slice(0, p), k = p === ply ? known : knownMoves(tree, more, before, steps[p].fen);
    const m = [...k.own, ...k.more].find((x) => x.san === san), u = m && useOf(m, before);
    return u ? noteFor(u.line, u.ply) : explain(steps[p].fen, san, before.at(-1));
  };
  const slip = (by: string, moves: string[], text: string) => setSlips((s) => (s[ply] ? s : { ...s, [ply]: { ply, tried: by, good: moves, text } }));

  async function play(san: string) {
    if (!mine || view !== null || tried) return;
    const accept = () => { setPath([...path, san]); setTried(null); setMsg(null); setHelp(0); };
    if (sure.includes(san) || right?.includes(san)) return accept();
    setTried({ san, verdict: 'asking' }); setMsg(null);
    const moves = await goodMoves();
    if (!alive.current) return;
    if (moves.includes(san)) return accept();
    const noted = fault(noteAt(ply, san)), v = noted ? { fine: false, text: noted } : await judge(fen, san, moves);
    if (!alive.current) return;
    if (v?.fine && unsure.includes(san)) return accept();
    if (v?.fine) {
      setMsg({ kind: 'info', text: `${san} is one of the best moves too. ${withoutNext(noteAt(ply, san))} No line of this opening goes on from it, so it is taken back. Can you find ${moves.length > 1 ? 'a move' : 'the move'} the lines play?` });
    } else {
      const text = v?.text ?? 'None of the lines plays it here.', again = !!slips[ply];
      sound('wrong'); slip(san, moves, text);
      if (again) setHelp(2);
      setMsg({ kind: 'wrong', text: `${san} is not one of the best moves. ${text}${again ? '' : ' Try once more.'}` });
    }
    setTried({ san, verdict: v?.fine ? 'fine' : 'bad' });
    setTimeout(() => { if (alive.current) setTried(null); }, 900);
  }

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') setView((v) => Math.max(0, (v ?? ply) - 1));
      if (e.key === 'ArrowRight') setView((v) => (v === null || v + 1 >= ply ? null : v + 1));
    };
    addEventListener('keydown', f);
    return () => removeEventListener('keydown', f);
  }, [ply]);

  const at = view ?? ply;
  const trial = useMemo(() => {
    if (!tried) return null;
    const c = new Chess(fen), m = c.move(tried.san);
    return { fen: c.fen(), last: [m.from, m.to] as [string, string] };
  }, [fen, tried?.san]);
  const board = view === null && trial ? trial : steps[at];
  const lastMine = at > 0 && sideOfPly(at - 1) === side;
  const badge = !board.last ? null : view === null && tried
    ? tried.verdict === 'asking' ? null : tried.verdict === 'bad' ? { square: board.last[1], className: 'c-blunder', text: '✕' } : { square: board.last[1], className: 'c-good', text: '✓' }
    : lastMine ? { square: board.last[1], className: 'c-best', text: '✓' } : null;
  const shapes: Shape[] = !mine || view !== null || tried || !help || !right ? [] : right.map((san) => {
    const m = new Chess(fen).move(san);
    return help === 2 ? [m.from, m.to, 'green'] : [m.from, null, 'blue'];
  });

  // The last move, plus the student's own move before it, so both ideas can be read together.
  const notes = at === 0 ? [] : view === null && !done && at > 1 && !lastMine ? [at - 2, at - 1] : [at - 1];
  const others = (p: number) => (good[steps[p].fen] ?? []).filter((m) => m !== path[p]);
  const own = path.filter((_, i) => sideOfPly(i) === side).length;
  const missed = Object.values(slips);
  const whole = path.join(' '), same = (l: Line) => l.moves.join(' ') === whole;
  const ends = done ? tree.get(epd(fen))?.ends ?? [] : [];
  const line = done ? ends.find(same) ?? ends[0] ?? more.find(same) : undefined;
  const name = useMemo(() => (done ? openingOf(path) : null), [done]);

  return (
    <div className="trainer">
      <div>
        <Board fen={board.fen} side={side} movable={mine && view === null && !tried ? side : null} lastMove={board.last} shapes={shapes} badge={badge} onMove={(san) => void play(san)} quiet={!tried && !!msg} />
        <div className="board-foot">
          <span>{name ? <><b>{name.eco}</b> {name.name}</> : ply ? numbered([path[at - 1] ?? path[0]], Math.max(0, at - 1)) : 'Starting position'}</span>
          <span className="nav-moves">
            <button aria-label="Previous move" disabled={at === 0} onClick={() => setView(at - 1)}>←</button>
            <button aria-label="Next move" disabled={view === null} onClick={() => setView(view! + 1 >= ply ? null : view! + 1)}>→</button>
          </span>
        </div>
      </div>

      <section className="coach" aria-live="polite">
        <header className="free"><p>Best moves as {side === 'white' ? 'White' : 'Black'}</p><h1>{done && line ? line.name : course.name}</h1>
          {!ply && <p>You are not told which line this is. Any good move that one of its lines plays is right, not only the main one.</p>}</header>

        {done && (
          <div className="finish">
            <h2>{missed.length ? `${own - missed.length} of ${own} right first time` : 'Every move was right'}</h2>
            <p>{line ? <>That was <b>{line.name}</b>. </> : ''}The next round can go another way.</p>
            <div className="row">
              <button className="primary" autoFocus onClick={onAgain}>Play again</button>
              {line && <a className="button" href={`#/train/${encodeURIComponent(line.id.slice(0, line.id.lastIndexOf('/')))}?mode=learn&line=${encodeURIComponent(line.id)}`}>Learn this line</a>}
              <a className="button" href={`#/analysis?moves=${path.join(',')}&side=${side}`}>Analyse</a>
            </div>
          </div>
        )}
        {done && !!missed.length && <div className="note"><b>To look at again</b>{missed.map((s) => <p key={s.ply}><b>{numbered([s.tried || '?'], s.ply)}</b> {s.text} Right here: {list(s.good)}.</p>)}</div>}
        {done && view === null && line?.end && <div className="note end"><b>Where this leaves you</b><p>{line.end}</p></div>}

        {notes.map((p) => {
          const me = sideOfPly(p) === side, also = me ? others(p) : [];
          return (
            <div className="note" key={p}><b>{numbered([path[p]], p)}</b> <span>{me ? 'your move, one of the best' : 'their move'}</span><p>{me && !done && p >= ply - 2 ? withoutNext(noteAt(p)) : noteAt(p)}</p>
              {!!also.length && <details className="also"><summary>{also.length === 1 ? '1 other good move' : `${also.length} other good moves`} here</summary>{also.map((m) => <p key={m}><b>{m}</b> {brief(noteAt(p, m))}</p>)}</details>}
            </div>
          );
        })}
        {view !== null && <button onClick={() => setView(null)}>Back to the current move</button>}

        {mine && view === null && (
          <>
            {tried?.verdict === 'asking' ? <p className="info">Checking {tried.san}</p>
              : msg ? <p className={msg.kind}>{msg.text}</p>
              : <div className="ask"><b>{side === 'white' ? 'White' : 'Black'} to move</b><p>{right && right.length > 1 ? `The lines play ${right.length} good moves here. Find one of them.` : 'Find the best move, or one of the best.'}</p></div>}
            {help === 2 && right && right.map((m) => <div className="note" key={m}><b>{numbered([m], ply)}</b><p>{noteAt(ply, m)}</p></div>)}
            <form className="type-move" onSubmit={(e) => {
              e.preventDefault();
              if (tried) return; // a move is being taken back: keep what was typed
              let san = '';
              try { san = new Chess(fenAfter(path)).move(typed.trim()).san; } catch { setMsg({ kind: 'info', text: `"${typed}" is not a legal move here. Use notation such as Nf3 or O-O.` }); }
              if (san) { void play(san); setTyped(''); }
            }}>
              <input aria-label="Type a move" placeholder="Or type a move, e.g. Nf3" value={typed} onChange={(e) => setTyped(e.target.value)} />
              {help < 2 && right && <button type="button" disabled={!!tried} onClick={() => { slip('', right, 'You asked for help.'); setHelp(help + 1); }}>{help ? 'Show moves' : 'Hint'}</button>}
            </form>
          </>
        )}
        <MoveList moves={path} at={at} limit={ply} onPick={(i) => setView(i >= ply ? null : i)} />
      </section>
    </div>
  );
}
