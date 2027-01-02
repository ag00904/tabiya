import type { Course } from './types';
export type Level = 'easy' | 'medium' | 'hard';
export const LEVELS: Record<Level, { name: string; depth: number; lines: number; blind: number }>;
export function choose<T>(items: T[], weights: number[], random?: () => number): T;
export function humanReply(counts: Record<string, number> | undefined, random?: () => number): { san: string; share: number } | null;
export function fallible(lines: { cp: number; pv: string[] }[], me: 1 | -1, level: Level, random?: () => number): string | null;
export function gamePgn(moves: string[], o: { white: string; black: string; result: string; date: string; event: string }): string;
export function coursePgn(course: Pick<Course, 'name' | 'lines'>): string;
export function materialLead(fen: string): number;
