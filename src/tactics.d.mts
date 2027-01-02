export interface Bad { text: string; kind: string; net: number | null; key: { square: string; type: string; by: string } | null }
export function whyBad(fen: string, san: string, o: { reply: string[]; best?: string[]; mate?: number; loss?: number }): Bad | null;
export function standing(cp: number): string;
