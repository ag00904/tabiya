export type Sound = 'click' | 'move' | 'capture' | 'castle' | 'wrong' | 'check' | 'promote' | 'done' | 'mate';
export const LENGTH: Record<Sound, number>;
export function soundOf(san: string): Sound;
export function soundBetween(before: string, after: string, last?: [string, string] | null): Sound | null;
export function render(kind: Sound, rate: number): Float32Array<ArrayBuffer>;
