import type { Chess } from 'chess.js';
export type MoveClass = 'brilliant' | 'great' | 'best' | 'excellent' | 'good' | 'book' | 'forced' | 'inaccuracy' | 'mistake' | 'blunder';
export interface RateLine { cp: number; pv: string[] }
export interface RatedMove { cls: MoveClass; loss: number; white: boolean; acc: number }
export interface Rated { moves: RatedMove[]; chances: number[]; cps: number[]; accuracy: Record<'white' | 'black', number | null>; rating: Record<'white' | 'black', number | null> }
export function winPct(cp: number): number;
export function winnable(chess: Chess, square: string): number;
export function sacrifice(fen: string, san: string): { square: string; piece: string; net: number } | null;
export function accuracies(chances: number[], accs: number[], whiteFirst?: boolean): Record<'white' | 'black', number | null>;
export function rateGame(g: { fens: string[]; sans: string[]; ucis: string[]; evals: RateLine[][]; book?: boolean[]; drawn?: boolean; ratings?: { white?: number; black?: number } }): Rated;
