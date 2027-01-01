export interface IdeaOptions {
  prev?: { to: string; captured?: string } | null;
  you?: 'w' | 'b' | null;
  after?: { cp: number; pv: string[] } | null;
  loss?: number;
  punish?: string[];
  best?: string[];
}
export function idea(fen: string, san: string, o?: IdeaOptions): string;
