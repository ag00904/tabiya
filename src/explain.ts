import { idea } from './ideas.mjs';

/** Plain-language description of a move, worked out from the board. Used where no written note exists. */
export function explain(fen: string, san: string, previous?: string): string {
  const to = previous?.includes('x') && previous.match(/x([a-h][1-8])/)?.[1];
  return idea(fen, san, { prev: to ? { to, captured: 'p' } : null });
}
