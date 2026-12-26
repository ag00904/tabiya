export function epd(fen: string): string;
export function hash(str: string): string;
export function posKey(fen: string): string;
export function slug(s: string): string;
export function parseLine(text: string): { moves: string[]; notes: Record<number, string>; puzzleFrom: number | null };
export function parsePgn(text: string): { chapter: string; moves: string[]; notes: Record<number, string> }[];
