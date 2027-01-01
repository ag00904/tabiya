export type Side = 'white' | 'black';

export interface Line {
  id: string;
  name: string;
  chapter: string;
  moves: string[];
  /** Explanation per ply (index into moves). */
  notes: Record<number, string>;
  /** First ply the student has to find, when the line starts from a mistake. */
  puzzleFrom: number | null;
  /** The written line this one branches from, and the number of moves up to the branch. */
  parent?: string;
  branch?: number;
  /** Share of the opening's games that reach this line. */
  weight?: number;
  /** The same for the whole group of lines this one opens. Decides what is learned first. */
  rank?: number;
  /** Where the line leaves the student, and what to do next. */
  end?: string;
}

export interface Course {
  id: string;
  name: string;
  side: Side;
  level: string;
  style: string;
  first: string;
  blurb: string;
  ideas: string[];
  lines: Line[];
  source: 'course' | 'catalogue' | 'custom' | 'leaks';
}

export interface Family {
  id: string;
  name: string;
  lines: number[];
  ecos: string;
  side: Side;
  moves: string;
}

export interface OpeningsData {
  /** `rest` continues the named line until the opening is over. */
  lines: [eco: string, name: string, moves: string, rest: string][];
  families: Family[];
}

export interface Leak {
  key: string;
  side: Side;
  /** Moves from the start up to the position where the mistake is made. */
  path: string[];
  played: string;
  best: string;
  pv: string[];
  /** Winning chances lost, in percentage points. */
  loss: number;
  count: number;
  /** How many reviewed games reached the position. */
  seen: number;
  opening: string;
  urls: string[];
}

export interface OpeningStat {
  side: Side;
  family: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  score: number;
  /** Score the ratings predicted. */
  expected: number;
  /** Average winning chances after the opening, 0 to 100. */
  exit: number;
  bookPly: number;
  mistakes: number;
  variations: [string, number][];
}

export interface Report {
  username: string;
  created: number;
  games: number;
  from: number;
  to: number;
  ratings: Record<string, number>;
  rating: number;
  sides: Record<Side, { games: number; score: number; exit: number; accuracy: number }>;
  openings: OpeningStat[];
  leaks: Leak[];
  bookPly: number;
  lastGame: string;
  classes: string[];
}

export interface PlanModule {
  id: string;
  kind: 'leaks' | 'repair' | 'build' | 'deepen';
  title: string;
  why: string;
  courseId: string;
  lineIds: string[];
}

export interface Plan {
  created: number;
  username: string;
  modules: PlanModule[];
  leakCourse: Course;
}
