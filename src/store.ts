import { useSyncExternalStore } from 'react';
import { Chess } from 'chess.js';
import { createEmptyCard, fsrs, Rating, type Card } from 'ts-fsrs';
import { epd } from './chesslib.mjs';
import { emptyState, mergeStates } from './merge.mjs';
import type { Course, Plan, Report } from './types';

export interface CardState { card: Card; last: number; reviews: number; misses: number }
/** A position the student got wrong in training. `ok` counts the rounds since then in which the move was found. */
export interface Spot { t: number; path: string[]; want: string[]; line?: string; tried: Record<string, number>; misses: number; ok: number }
export interface LinkedAccount { username: string; avatar?: string }
interface Fields { plan: Plan | null; report: Report | null; chesscom: LinkedAccount | null; dailyGoal: number; theme: 'auto' | 'light' | 'dark'; sound: boolean; clicks: boolean }
type Stamped<T> = { t: number; value: T };

export interface Data {
  v: 1;
  cards: Record<string, CardState>;
  days: Record<string, number>;
  trials: Record<string, number>;
  customs: Record<string, Stamped<Course | null>>;
  spots: Record<string, Spot>;
  fields: { [K in keyof Fields]?: Stamped<Fields[K]> };
}

const KEY = 'tabiya';
const DEFAULTS: Fields = { plan: null, report: null, chesscom: null, dailyGoal: 5, theme: 'auto', sound: true, clicks: true };

function read(): Data {
  try { return { ...emptyState(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return emptyState(); }
}
let data = read();
const subs = new Set<() => void>();
let onLocalChange: (() => void) | null = null;
export const setChangeListener = (f: (() => void) | null) => { onLocalChange = f; };

function commit(next: Data, local = true) {
  data = next;
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage full or blocked: keep the session in memory */ }
  subs.forEach((f) => f());
  if (local) onLocalChange?.();
}
window.addEventListener('storage', (e) => { if (e.key === KEY) { data = read(); subs.forEach((f) => f()); } });

export const getData = () => data;
export const useData = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, getData);

export function field<K extends keyof Fields>(k: K, d: Data = data): Fields[K] {
  return (d.fields[k]?.value ?? DEFAULTS[k]) as Fields[K];
}
export function setField<K extends keyof Fields>(k: K, value: Fields[K]) {
  commit({ ...data, fields: { ...data.fields, [k]: { t: Date.now(), value } } });
}
export const customs = (d: Data = data) => Object.values(d.customs).map((c) => c.value).filter((c): c is Course => !!c);
export const setCustom = (id: string, value: Course | null) =>
  commit({ ...data, customs: { ...data.customs, [id]: { t: Date.now(), value } } });

/** Courses that live in the user's data rather than in the site. */
export const personalCourses = (d: Data = data): Course[] => {
  const plan = field('plan', d);
  return [...customs(d), ...(plan ? [plan.leakCourse] : [])];
};

// ---- spaced repetition
const scheduler = fsrs({ enable_short_term: false, request_retention: 0.9 });
export const today = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA');

export function recordReview(lineId: string, misses: number) {
  const now = new Date();
  const prev = data.cards[lineId];
  const rating = misses === 0 ? Rating.Good : misses === 1 ? Rating.Hard : Rating.Again;
  const { card } = scheduler.next(prev?.card ?? createEmptyCard(now), now, rating);
  const day = today();
  commit({
    ...data,
    cards: { ...data.cards, [lineId]: { card: JSON.parse(JSON.stringify(card)), last: +now, reviews: (prev?.reviews ?? 0) + 1, misses: (prev?.misses ?? 0) + misses } },
    days: { ...data.days, [day]: (data.days[day] ?? 0) + 1 },
  });
}
export const dueAt = (c: CardState) => +new Date(c.card.due);
export function dueLines(d: Data = data) {
  const end = new Date(); end.setHours(23, 59, 59, 999);
  return Object.entries(d.cards).filter(([, c]) => dueAt(c) <= +end).sort((a, b) => dueAt(a[1]) - dueAt(b[1])).map(([id]) => id);
}
export function streak(d: Data = data) {
  let n = 0;
  const t = new Date();
  if (!d.days[today(+t)]) t.setDate(t.getDate() - 1);
  while (d.days[today(+t)]) { n++; t.setDate(t.getDate() - 1); }
  return n;
}
export function recordTrial(id: string, score: number) {
  if (score > (data.trials[id] ?? 0)) commit({ ...data, trials: { ...data.trials, [id]: score } });
}

// ---- trouble spots
const CLEARED = 2, KEEP_SPOTS = 300;
export const openSpots = (d: Data = data) => Object.entries(d.spots).filter(([, s]) => s.ok < CLEARED).sort((a, b) => a[1].ok - b[1].ok || b[1].misses - a[1].misses || b[1].t - a[1].t);
const putSpot = (key: string, s: Spot) => commit({ ...data, spots: Object.fromEntries(Object.entries({ ...data.spots, [key]: s }).sort((a, b) => b[1].t - a[1].t).slice(0, KEEP_SPOTS)) });
export function spotMiss({ path, want, line, tried }: { path: string[]; want: string[]; line?: string; tried?: string }) {
  if (!want.length) return;
  const c = new Chess();
  path.forEach((m) => c.move(m));
  const key = epd(c.fen()), old = data.spots[key];
  putSpot(key, { t: Date.now(), path, want: [...new Set([...want, ...(old?.want ?? [])])], line: line ?? old?.line, tried: tried ? { ...old?.tried, [tried]: (old?.tried[tried] ?? 0) + 1 } : old?.tried ?? {}, misses: (old?.misses ?? 0) + 1, ok: 0 });
}
export const spotHit = (key: string) => { const s = data.spots[key]; if (s) putSpot(key, { ...s, t: Date.now(), ok: s.ok + 1 }); };
export const clearSpot = (key: string) => { const s = data.spots[key]; if (s) putSpot(key, { ...s, t: Date.now(), ok: CLEARED }); };

// Counters only grow, so they live with the time trial bests, where the highest value wins when devices are merged.
type Outcome = 'win' | 'draw' | 'loss';
const tally = (id: string, o: Outcome) => `play/${id}/${o}`;
export const addResult = (id: string, o: Outcome) => recordTrial(tally(id, o), (data.trials[tally(id, o)] ?? 0) + 1);
export const resultsOf = (id: string, d: Data = data) => ({ win: d.trials[tally(id, 'win')] ?? 0, draw: d.trials[tally(id, 'draw')] ?? 0, loss: d.trials[tally(id, 'loss')] ?? 0 });

// ---- backup and sync
export const replaceData = (d: Data, local = false) => commit({ ...emptyState(), ...d }, local);
export const mergeIn = (d: Data) => commit(mergeStates(data, d));
export const clearData = () => commit(emptyState(), false);
