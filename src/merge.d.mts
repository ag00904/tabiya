import type { Data } from './store';
export function emptyState(): Data;
export function mergeStates(a: Data, b: Data): Data;
export function canonical(v: unknown): string;
