import type { Line } from './types';
export interface TreeMove { san: string; weight: number; uses: { line: Line; ply: number }[] }
export type Tree = Map<string, { moves: Map<string, TreeMove>; ends: Line[] }>;
export const START: string;
export function buildTree(lines: Line[]): Tree;
export function movesAt(tree: Tree, fen: string): TreeMove[];
export function knownMoves(tree: Tree, more: Line[], path: string[], fen: string): { own: TreeMove[]; more: TreeMove[]; back: TreeMove[] };
export function useOf(move: TreeMove, path: string[]): { line: Line; ply: number } | undefined;
export function pickReply(moves: TreeMove[], met?: (san: string) => number, random?: () => number): TreeMove;
