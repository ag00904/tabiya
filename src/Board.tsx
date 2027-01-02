import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Chess } from 'chess.js';
import { sound } from './sound';
import { soundBetween } from './sounds.mjs';
import type { Side } from './types';

export type Shape = [from: string, to: string | null, brush: 'green' | 'red' | 'blue' | 'yellow'];

interface Props {
  fen: string;
  side: Side;
  /** Which colour the user may move. */
  movable?: Side | 'both' | null;
  lastMove?: [string, string] | null;
  shapes?: Shape[];
  /** Answer 'wrong' to mark the move as a mistake before the piece goes back. */
  onMove?: (san: string) => 'wrong' | void;
  /** Change position without a sound. */
  quiet?: boolean;
  /** Small mark on the corner of a square, such as the rating of the last move. */
  badge?: { square: string; className: string; text: string } | null;
}

/** Chess board with drag, click-to-move, touch and arrows. A pawn that reaches the end asks what to become. */
export function Board({ fen, side, movable = null, lastMove, shapes = [], onMove, badge, quiet = false }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const move = useRef(onMove);
  move.current = onMove;
  const draw = useRef(() => {});
  const shown = useRef({ fen, last: lastMove });
  const back = useRef(0);
  const [miss, setMiss] = useState<{ square: string; n: number } | null>(null);
  const [promo, setPromo] = useState<{ square: string; color: Side; pick: (p: string | null) => void } | null>(null);
  const shapeKey = JSON.stringify(shapes);

  // A layout effect, because it is cleaned up before the next frame. A plain effect can be cleaned up after it.
  useLayoutEffect(() => {
    api.current = Chessground(el.current!, { animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 220 }, drawable: { enabled: true } });
    const ro = new ResizeObserver(() => { if (el.current?.clientWidth) { api.current?.redrawAll(); draw.current(); } });
    ro.observe(el.current!);
    return () => {
      clearTimeout(back.current);
      ro.disconnect();
      // A redraw may still be queued for the next frame, when the removed board has no size to place arrows on.
      if (api.current) api.current.state.drawable.autoShapes = [];
      api.current?.destroy();
    };
  }, []);

  // Every change of position is heard here, so all boards sound alike however the move was made.
  useEffect(() => {
    const was = shown.current;
    shown.current = { fen, last: lastMove };
    const kind = (lastMove || was.last) && soundBetween(was.fen, fen, lastMove);
    if (kind && !quiet) sound(kind);
    if (kind) setMiss(null);
  }, [fen]);

  useEffect(() => {
    clearTimeout(back.current);
    setPromo(null);
    const chess = new Chess(fen);
    const turn: Side = chess.turn() === 'w' ? 'white' : 'black';
    const can = movable === 'both' || movable === turn;
    const dests = new Map<Key, Key[]>();
    if (can) for (const m of chess.moves({ verbose: true })) dests.set(m.from as Key, [...(dests.get(m.from as Key) ?? []), m.to as Key]);
    api.current!.set({
      fen, orientation: side, turnColor: turn, check: chess.inCheck(), lastMove: lastMove ? (lastMove as Key[]) : undefined,
      movable: {
        free: false, color: can ? turn : undefined, dests, showDests: true,
        events: {
          after: (from, to) => {
            const undo = () => api.current?.set({ fen, turnColor: turn, check: chess.inCheck(), lastMove: lastMove ? (lastMove as Key[]) : undefined, movable: { dests } });
            const choice = chess.moves({ verbose: true }).some((m) => m.from === from && m.to === to && m.promotion);
            if (!choice) return finish();
            setPromo({ square: to, color: turn, pick: (p) => { setPromo(null); if (p) finish(p); else undo(); } });
            function finish(promotion?: string) {
              const m = new Chess(fen).move({ from, to, promotion });
              // The parent decides whether the move stands. If it does not, the piece goes back and can be moved again.
              let answer: 'wrong' | void;
              flushSync(() => { answer = move.current?.(m.san); });
              if (shown.current.fen !== fen) return;
              if (answer! !== 'wrong') return undo();
              setMiss((x) => ({ square: to, n: (x?.n ?? 0) + 1 }));
              back.current = window.setTimeout(undo, 260);
            }
          },
        },
      },
    });
  }, [fen, side, movable, lastMove?.[0], lastMove?.[1]]);

  // Arrows need a measured board, so they are drawn again whenever its size changes.
  draw.current = () => {
    const size = el.current?.querySelector('cg-board')?.getBoundingClientRect();
    if (!size?.width || !size.height) return;
    api.current?.state.dom.bounds.clear();
    api.current?.setAutoShapes((JSON.parse(shapeKey) as Shape[]).map(([orig, dest, brush]) => ({ orig, dest: dest ?? undefined, brush }) as DrawShape));
  };
  useEffect(() => draw.current(), [shapeKey, fen]);

  return <div className={`board${miss ? ` miss-${miss.n % 2}` : ''}`} role={promo ? 'group' : 'img'} aria-label={describe(fen, side)}><div ref={el} />
    {miss && <i key={miss.n} className="board-miss" aria-hidden="true" style={place(miss.square, side)} />}
    {promo && <div className="promote cg-wrap" onClick={() => promo.pick(null)} onKeyDown={(e) => { if (e.key === 'Escape') promo.pick(null); }}>
      <div role="group" aria-label="Promote to" style={{ left: place(promo.square, side).left, [promo.color === side ? 'top' : 'bottom']: 0, flexDirection: promo.color === side ? 'column' : 'column-reverse' }}>
        {['queen', 'knight', 'rook', 'bishop'].map((p, i) => <button key={p} autoFocus={!i} aria-label={p} onClick={(e) => { e.stopPropagation(); promo.pick(p === 'knight' ? 'n' : p[0]); }}><i ref={(n) => { if (n && !n.firstChild) { const x = document.createElement('piece'); x.className = `${p} ${promo.color}`; n.append(x); } }} /></button>)}
      </div></div>}
    {badge && <span key={badge.square + badge.text + fen} className={`board-badge ${badge.className}`} aria-hidden="true" style={corner(badge.square, side)}>{badge.text}</span>}</div>;
}

function place(square: string, side: Side) {
  const file = square.charCodeAt(0) - 97, rank = +square[1] - 1;
  return { left: `${(side === 'white' ? file : 7 - file) * 12.5}%`, top: `${(side === 'white' ? 7 - rank : rank) * 12.5}%` };
}
function corner(square: string, side: Side) {
  const file = square.charCodeAt(0) - 97, rank = +square[1] - 1;
  return { left: `${(side === 'white' ? file + 1 : 8 - file) * 12.5}%`, top: `${Math.max(1, (side === 'white' ? 7 - rank : rank) * 12.5)}%` };
}
const describe = (fen: string, side: Side) => `Chess board seen from ${side}. ${fen.split(' ')[1] === 'w' ? 'White' : 'Black'} to move. Position: ${fen.split(' ')[0]}`;
