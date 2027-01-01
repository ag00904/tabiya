import type { Rated } from './rate.mjs';
export interface Commentary {
  /** What the move does, or what is wrong with it. */
  why: string;
  /** Why the engine's move was better. */
  better?: string;
  /** How the game could go on after the move, and after the better one. */
  played?: string;
  best?: string;
}
export function commentary(
  g: { fens: string[]; sans: string[]; ucis: string[]; offset: number; drawn?: boolean; opening?: ({ name: string } | null)[] },
  r: Rated, evals: { cp: number; mate: number | null; pv: string[] }[][], i: number, notes?: Record<string, string>,
): Commentary;
