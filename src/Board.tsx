import { useEffect, useRef } from 'react';
import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Chess } from 'chess.js';
import type { Side } from './types';

export type Shape = [from: string, to: string | null, brush: 'green' | 'red' | 'blue' | 'yellow'];

interface Props {
  fen: string;
  side: Side;
  /** Which colour the user may move. */
  movable?: Side | 'both' | null;
  lastMove?: [string, string] | null;
  shapes?: Shape[];
  onMove?: (san: string) => void;
  /** Small mark on the corner of a square, such as the rating of the last move. */
  badge?: { square: string; className: string; text: string } | null;
}

/** Chess board with drag, click-to-move, touch and arrows. Pawns promote to a queen. */
export function Board({ fen, side, movable = null, lastMove, shapes = [], onMove, badge }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const move = useRef(onMove);
  move.current = onMove;
  const draw = useRef(() => {});
  const shapeKey = JSON.stringify(shapes);

  useEffect(() => {
    api.current = Chessground(el.current!, { animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 220 }, drawable: { enabled: true } });
    const ro = new ResizeObserver(() => { if (el.current?.clientWidth) { api.current?.redrawAll(); draw.current(); } });
    ro.observe(el.current!);
    return () => {
      ro.disconnect();
      // A redraw may still be queued for the next frame, when the removed board has no size to place arrows on.
      if (api.current) api.current.state.drawable.autoShapes = [];
      api.current?.destroy();
    };
  }, []);

  useEffect(() => {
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
            const c = new Chess(fen);
            const m = c.move({ from, to, promotion: 'q' });
            // The parent decides whether the move stands; put the old position back until it does.
            api.current!.set({ fen, turnColor: turn });
            move.current?.(m.san);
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

  return <div className="board" role="img" aria-label={describe(fen, side)}><div ref={el} />
    {badge && <span className={`board-badge ${badge.className}`} aria-hidden="true" style={corner(badge.square, side)}>{badge.text}</span>}</div>;
}

function corner(square: string, side: Side) {
  const file = square.charCodeAt(0) - 97, rank = +square[1] - 1;
  return { left: `${(side === 'white' ? file + 1 : 8 - file) * 12.5}%`, top: `${Math.max(1, (side === 'white' ? 7 - rank : rank) * 12.5)}%` };
}
const describe = (fen: string, side: Side) => `Chess board seen from ${side}. ${fen.split(' ')[1] === 'w' ? 'White' : 'Black'} to move. Position: ${fen.split(' ')[0]}`;
