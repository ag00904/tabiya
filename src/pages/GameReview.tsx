import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Chess } from 'chess.js';
import { Board, type Shape } from '../Board';
import { getGames, getProfile } from '../chesscom';
import { loadIdeas, numbered } from '../data';
import { Engine, formatEval, loadFullEngine, winPct, type Eval } from '../engine';
import { analyseGame, branchOf, CLASSES, comment, forgetReview, GLYPH, infoOf, LABEL, parseGameText, rate, savedReviews, saveReview, splitPgn, type GameInfo, type Known, type ParsedGame, type SavedLine, type SavedReview } from '../gamereview';
import { connectLichess, disconnectLichess, lichessGame, lichessGames, lichessId, lichessLogin, lichessName } from '../lichess';
import { uciToSan } from '../review';
import { field, setField, useData } from '../store';
import type { Commentary } from '../commentary.mjs';
import type { MoveClass, Rated } from '../rate.mjs';
import type { Side } from '../types';
import { Meter } from '../ui';
import { savedGame } from '../Play';

const SOURCES = [['chesscom', 'chess.com'], ['lichess', 'lichess'], ['pgn', 'PGN or link']] as const;
type Source = (typeof SOURCES)[number][0];
const DEPTHS = [[13, 'Quick'], [16, 'Standard'], [20, 'Deep']] as const;
interface Prefs { source: Source; lichess: string; full: boolean; depth: number }

// The full engine needs a few hundred megabytes of memory for each worker, which phones do not have to spare.
const small = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
const workers = (full: boolean) => Math.max(1, Math.min(full ? (memory >= 8 ? 4 : 2) : 4, (navigator.hardwareConcurrency || 2) - 1));

function readPrefs(): Prefs {
  const d: Prefs = { source: 'chesscom', lichess: '', full: !small, depth: 16 };
  try { return { ...d, ...JSON.parse(localStorage.getItem('tabiya-game-prefs') ?? '{}') }; } catch { return d; }
}
const savePrefs = (p: Prefs) => { try { localStorage.setItem('tabiya-game-prefs', JSON.stringify(p)); } catch { /* storage blocked */ } };

interface Phase { text: string; done: number; total: number; game: ParsedGame }

export function GameReview({ query }: { query: URLSearchParams }) {
  const [prefs, setPrefsState] = useState(readPrefs);
  const setPrefs = (p: Partial<Prefs>) => { const n = { ...prefs, ...p }; savePrefs(n); setPrefsState(n); };
  const [phase, setPhase] = useState<Phase | null>(null);
  const [shown, setShown] = useState<SavedReview | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const engine = useRef<Engine | null>(null), run = useRef(0);
  const cancel = () => { run.current++; engine.current?.destroy(); engine.current = null; setPhase(null); };
  useEffect(() => () => { run.current++; engine.current?.destroy(); }, []);
  // The address names the review, so links, reloads and the back button work.
  useEffect(() => { cancel(); setErr(''); setNote(''); setShown(savedReviews().find((r) => r.info.id === query.get('id')) ?? null); }, [query]);

  // A practice game that has just been played comes straight here.
  useEffect(() => {
    if (query.get('from') !== 'play') return;
    const g = savedGame();
    history.replaceState(null, '', '#/game');
    if (g?.pgn) void start(g.pgn, g.side === 'black' ? 'black' : 'white');
  }, [query]);

  async function start(pgn: string, side: Side, use = prefs) {
    setErr(''); setNote('');
    let game: ParsedGame;
    try { game = parseGameText(pgn); } catch (e) { setErr((e as Error).message); return; }
    const old = savedReviews().find((r) => r.info.id === game.info.id);
    if (old && old.depth >= use.depth && (old.full || !use.full)) { open(old); return; }
    cancel(); setShown(null);
    const me = run.current, live = () => run.current === me;
    const attempt = async (full: boolean) => {
      let wasm: string | undefined;
      if (full) {
        setPhase({ text: 'Getting Stockfish ready', done: 0, total: 1, game });
        wasm = await loadFullEngine((done, total) => live() && setPhase({ text: 'Downloading Stockfish, only needed once', done, total, game }));
        if (!live()) return;
      }
      const e = new Engine(workers(full), wasm);
      engine.current = e;
      setPhase({ text: 'Stockfish is reading the game', done: 0, total: game.fens.length, game });
      const evals = await analyseGame(game, e, use.depth, (done, total, checking) => live() && setPhase({ text: checking ? 'Looking deeper at the key moments' : 'Stockfish is reading the game', done, total, game }));
      e.destroy();
      if (!live()) return;
      engine.current = null;
      const r: SavedReview = { info: game.info, side, depth: use.depth, full, at: Date.now(), evals };
      saveReview(r); setPhase(null); open(r);
    };
    try {
      try { await attempt(use.full); } catch (e) {
        if (!live() || !use.full) throw e;
        engine.current?.destroy();
        await attempt(false);
        if (live()) setNote('The full-strength engine could not run here, so the small Stockfish reviewed this game.');
      }
    } catch (e) { if (live()) { cancel(); setErr((e as Error).message); } }
  }
  function open(r: SavedReview) { history.replaceState(null, '', `#/game?id=${r.info.id}`); setShown(r); scrollTo(0, 0); }

  if (shown) return <ReviewBoard key={`${shown.info.id}${shown.at}`} review={shown} note={note} prefs={prefs} redo={(depth) => start(shown.info.pgn, shown.side, { ...prefs, full: true, depth })} />;
  return (
    <>
      <h1>Game review</h1>
      <p className="lead">Pick one game. Stockfish checks every move, rates it from brilliant to blunder and shows what was better.</p>
      {phase ? (
        <div className="panel progress" role="status"><h2>{phase.text}</h2>
          <p>{phase.game.info.white.name} against {phase.game.info.black.name}</p><Meter value={phase.done} max={phase.total} label={phase.text} />
          <p className="muted">{phase.total > 1e6 ? `${Math.round(phase.done / 1048576)} of ${Math.round(phase.total / 1048576)} MB` : `${phase.done} of ${phase.total} positions`}. Everything runs in this tab, so keep it open.</p>
          <button onClick={cancel}>Cancel</button></div>
      ) : <Picker prefs={prefs} setPrefs={setPrefs} start={start} err={err} setErr={setErr} open={open} />}
    </>
  );
}

function Picker({ prefs, setPrefs, start, err, setErr, open }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; start: (pgn: string, side: Side) => void; err: string; setErr: (e: string) => void; open: (r: SavedReview) => void }) {
  const linked = field('chesscom', useData());
  const { source } = prefs;
  const [names, setNames] = useState({ chesscom: linked?.username ?? '', lichess: prefs.lichess || (lichessLogin()?.user ?? '') });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ user: string; games: GameInfo[]; asked: number } | null>(null);
  const [saved, setSaved] = useState(savedReviews);
  const [login, setLogin] = useState(lichessLogin);
  const site = source === 'lichess' ? 'lichess' : 'chesscom';
  const sideOf = (g: GameInfo, user: string): Side => (user && g.black.name.toLowerCase() === user.toLowerCase() ? 'black' : 'white');

  async function load(count: number) {
    setErr(''); setBusy(true);
    try {
      let pgns: string[], user: string;
      if (site === 'chesscom') {
        const p = await getProfile(names.chesscom);
        user = p.username;
        pgns = (await getGames(user, count, ['bullet', 'blitz', 'rapid', 'daily'])).map((g) => g.pgn!);
        if (!linked) setField('chesscom', { username: p.username, avatar: p.avatar });
      } else {
        user = lichessName(names.lichess);
        pgns = await lichessGames(user, count);
        setPrefs({ lichess: user });
      }
      if (!pgns.length) throw new Error(`${user} has no finished standard games.`);
      setFound({ user, games: pgns.map(infoOf), asked: site === 'lichess' && !lichessLogin() ? Infinity : count });
    } catch (e) { setFound(null); setLogin(lichessLogin()); setErr((e as Error).message); } finally { setBusy(false); }
  }
  async function read(t: string) {
    setErr(''); setFound(null);
    const id = lichessId(t);
    if (/^\s*(https?:\/\/)?(www\.)?chess\.com\/\S+\s*$/.test(t)) { setErr('chess.com does not let other sites open a game from its link. Use the chess.com tab with a username, or paste the PGN from Share on the game page.'); return; }
    if (id) {
      setBusy(true);
      try { start(await lichessGame(id), 'white'); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
      return;
    }
    const all = splitPgn(t);
    if (!all.length) { setErr('Paste a PGN or a lichess link first.'); return; }
    const me = [linked?.username, prefs.lichess].find((u) => u && all.some((p) => { const g = infoOf(p); return [g.white.name, g.black.name].some((n) => n.toLowerCase() === u.toLowerCase()); })) ?? '';
    if (all.length > 1) setFound({ user: me, games: all.slice(0, 300).map(infoOf), asked: Infinity });
    else start(all[0], sideOf(infoOf(all[0]), me));
  }
  return (
    <>
      <div className="panel">
        <div className="seg" role="group" aria-label="Where the game is">{SOURCES.map(([id, label]) => <button key={id} aria-pressed={source === id} onClick={() => { setPrefs({ source: id }); setFound(null); setErr(''); }}>{label}</button>)}</div>
        {source === 'pgn' ? (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void read(text); }}>
            <label>PGN or lichess link<textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder="1. e4 e5 2. Nf3 Nc6" /></label>
            <div className="row"><button className="primary" disabled={busy || !text.trim()}>{busy ? 'Loading' : 'Review this game'}</button>
              <label className="button">Open a file<input className="hidden" type="file" accept=".pgn,text/plain" aria-label="PGN file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) void read(await f.text()); }} /></label></div>
          </form>
        ) : (
          <form className="link-form" onSubmit={(e) => { e.preventDefault(); void load(30); }}>
            <label htmlFor="player">{source === 'lichess' ? 'lichess' : 'chess.com'} username</label>
            <div className="row"><input id="player" value={names[site]} onChange={(e) => setNames({ ...names, [site]: e.target.value })} required autoCapitalize="none" autoComplete="off" spellCheck={false} />
              <button className="primary" disabled={busy}>{busy ? 'Loading' : 'Show games'}</button></div>
            {source === 'lichess' && (login
              ? <p className="muted">Connected to lichess as {login.user}. <button type="button" className="small" onClick={() => { disconnectLichess(); setLogin(null); setFound(null); }}>Disconnect</button></p>
              : <div className="row"><button type="button" onClick={() => connectLichess().catch((e) => setErr((e as Error).message))}>Connect lichess</button><small className="grow">Without connecting, lichess only shares a player's latest game. Connecting gives this site no rights over your account.</small></div>)}
          </form>
        )}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="row engine-choice">
          <label>Engine<select aria-label="Engine" value={prefs.full ? 'full' : 'small'} onChange={(e) => setPrefs({ full: e.target.value === 'full' })}><option value="full">Stockfish 19, full strength</option><option value="small">Stockfish 19, small</option></select></label>
          <label>Depth<select aria-label="Depth" value={prefs.depth} onChange={(e) => setPrefs({ depth: +e.target.value })}>{DEPTHS.map(([d, l]) => <option key={d} value={d}>{l} ({d})</option>)}</select></label>
          <small>{prefs.full ? 'The strongest version, the one to trust. The first review downloads 95 MB, later ones start at once.' : 'A 2 MB version that suits phones and slow connections.'}</small>
        </div>
      </div>
      {found && <><h2>{found.user ? `Games of ${found.user}` : 'Games in this file'}</h2>
        <ul className="list games">{found.games.map((g) => <li key={g.id}><GameRow g={g} side={sideOf(g, found.user)} mine={!!found.user} onPick={() => start(g.pgn, sideOf(g, found.user))} /></li>)}</ul>
        {found.games.length >= found.asked && <div className="row"><button disabled={busy} onClick={() => load(found.asked + 50)}>{busy ? 'Loading' : 'Show older games'}</button></div>}</>}
      {saved.length > 0 && <><h2>Your reviewed games</h2>
        <ul className="list games">{saved.map((r) => <li key={r.info.id}><GameRow g={r.info} side={r.side} mine onPick={() => open(r)} /><button className="small" aria-label={`Remove ${r.info.white.name} against ${r.info.black.name}`} onClick={() => { forgetReview(r.info.id); setSaved(savedReviews()); }}>Remove</button></li>)}</ul></>}
    </>
  );
}

function GameRow({ g, side, mine, onPick }: { g: GameInfo; side: Side; mine: boolean; onPick: () => void }) {
  const won = g.result === (side === 'white' ? '1-0' : '0-1'), draw = g.result === '1/2-1/2';
  const who = (p: GameInfo['white']) => `${p.name}${p.elo ? ` (${p.elo})` : ''}`;
  return (
    <button className="game-row" onClick={onPick}>
      <span><b>{who(g.white)}</b> against <b>{who(g.black)}</b><small>{[g.date, g.speed].filter(Boolean).join(', ')}</small></span>
      <span className={mine && won ? 'good' : mine && !draw && g.result !== '*' ? 'bad' : 'muted'}>{draw ? '½-½' : g.result === '*' ? 'unfinished' : g.result}</span>
    </button>
  );
}

function ReviewBoard({ review, note, prefs, redo }: { review: SavedReview; note: string; prefs: Prefs; redo: (depth: number) => void }) {
  const { info, evals } = review;
  const game = useMemo(() => parseGameText(info.pgn), [info]);
  const rated = useMemo(() => rate(game, evals), [game, evals]);
  const [at, setAt] = useState(0);
  const [side, setSide] = useState<Side>(review.side);
  /** Moves the visitor tries from a position of the game, and how many of them are on the board. */
  const [own, setOwn] = useState<{ moves: string[]; shown: number }>({ moves: [], shown: 0 });
  const tried = useMemo(() => own.moves.slice(0, own.shown), [own]);
  /** The checked version of the visitor's line, with the same ratings as the game. */
  const [checked, setChecked] = useState<{ line: ParsedGame; evals: SavedLine[][]; rated: Rated } | null>(null);
  const [live, setLive] = useState(false);
  const [lines, setLines] = useState<Eval[]>([]);
  const [err, setErr] = useState('');
  const engine = useRef<Engine | null>(null);
  const known = useRef<Known>(new Map());
  useMemo(() => game.fens.forEach((f, i) => known.current.set(f, { lines: evals[i] ?? [], deep: false })), [game, evals]);
  const n = game.sans.length;
  const jump = (i: number) => { setOwn({ moves: [], shown: 0 }); setChecked(null); setAt(Math.max(0, Math.min(n, i))); };

  const line = useMemo(() => (own.moves.length ? branchOf(game, at, own.moves) : game), [game, at, own.moves]);
  const now = at + tried.length;
  const pos = useMemo(() => ({ fen: line.fens[now], last: now ? line.squares[now - 1] : null, over: new Chess(line.fens[now]).isGameOver() || (line.drawn && now === line.sans.length) }), [line, now]);
  const thinking = (live && !pos.over) || tried.length > 0;

  const [, setReady] = useState(false);
  useEffect(() => { void loadIdeas().then(() => setReady(true)); }, []);
  useEffect(() => () => engine.current?.destroy(), []);
  useEffect(() => {
    setLines([]);
    if (!thinking) return;
    let on = true;
    void (async () => {
      try {
        if (!engine.current) {
          const wasm = review.full ? await loadFullEngine() : undefined;
          if (!on) return;
          engine.current = new Engine(Math.min(2, workers(review.full)), wasm);
        }
        if (own.moves.length) {
          const found = await analyseGame(line, engine.current, review.depth, undefined, known.current, at, () => on);
          if (on) setChecked({ line, evals: found, rated: rate(line, found) });
        }
        if (pos.over || !on) return;
        await engine.current.evaluate(pos.fen, 24, 3, (r) => on && setLines(r));
      } catch (e) { if (on && (e as Error).message !== 'Stopped') setErr((e as Error).message); }
    })();
    return () => { on = false; engine.current?.stop(); };
  }, [line, now, thinking]);
  function play(san: string) {
    if (!tried.length && game.sans[at] === san) jump(at + 1);
    else if (own.moves[own.shown] === san) setOwn({ ...own, shown: own.shown + 1 });
    else setOwn({ moves: [...tried, san], shown: tried.length + 1 });
  }
  const back = () => (own.shown > 1 ? setOwn({ ...own, shown: own.shown - 1 }) : jump(own.shown ? at : at - 1));
  const forward = () => (!own.shown ? jump(at + 1) : setOwn({ ...own, shown: Math.min(own.moves.length, own.shown + 1) }));
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || e.altKey || e.ctrlKey || e.metaKey) return;
      const go = { ArrowLeft: back, ArrowRight: forward, ArrowUp: () => jump(0), ArrowDown: () => jump(n) }[e.key];
      if (go) { e.preventDefault(); go(); }
    };
    addEventListener('keydown', f); return () => removeEventListener('keydown', f);
  }, [at, n, own]);

  // The visitor's line and the game are shown the same way; only where the verdicts come from differs.
  const mine = tried.length > 0;
  const verdicts = !mine ? { line: game, evals, rated } : checked && now <= checked.line.sans.length && checked.line.fens[now] === pos.fen && checked.line.sans[now - 1] === line.sans[now - 1] ? checked : null;
  const move = now && verdicts ? verdicts.rated.moves[now - 1] : null;
  const stored = verdicts?.evals[now] ?? [];
  const list: SavedLine[] = lines.filter(Boolean).length ? lines.filter(Boolean) : stored;
  const top = list[0];
  // Suggest the move the ratings are measured against, so that playing it is not rated as second best.
  const advice = stored[0] ?? top;
  const cp = top?.cp ?? verdicts?.rated.cps[now] ?? (mine ? rated.cps[at] : null);
  const chance = cp === null ? 50 : winPct(cp);
  const ply = game.offset + at + tried.length;
  const shapes: Shape[] = [];
  const weak = !!move && !['best', 'book', 'forced', 'brilliant', 'great'].includes(move.cls);
  if (live || (mine && !weak)) { if (advice?.pv[0] && (!mine || verdicts)) shapes.push([advice.pv[0].slice(0, 2), advice.pv[0].slice(2, 4), 'blue']); }
  else if (weak) {
    const b = verdicts!.evals[now - 1]?.[0]?.pv[0];
    if (b && b !== line.ucis[now - 1]) shapes.push([b.slice(0, 2), b.slice(2, 4), 'green']);
    // The answer that punishes the move, next to the move that was better.
    const r = verdicts!.evals[now]?.[0]?.pv[0];
    if (r && ['mistake', 'blunder', 'inaccuracy'].includes(move!.cls)) shapes.push([r.slice(0, 2), r.slice(2, 4), 'red']);
  }
  const key = useMemo(() => rated.moves.flatMap((m, i) => (['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'].includes(m.cls) ? [i + 1] : [])), [rated]);
  const nextKey = key.find((i) => i > at);
  const bar = (s: Side) => {
    const p = info[s], last = rated.moves.map((m, i) => i).filter((i) => i < at && rated.moves[i].white === (s === 'white')).at(-1);
    const clock = last === undefined ? null : game.clocks[last];
    return <div className="player"><span><i className={`dot ${s}`} />{p.name}{p.elo && <small>{p.elo}</small>}</span><span>{rated.accuracy[s] !== null && <small>{rated.accuracy[s]!.toFixed(1)}% accuracy</small>}{clock && <time>{clock}</time>}</span></div>;
  };
  const other: Side = side === 'white' ? 'black' : 'white';
  const opening = line.opening[now] ?? null;
  const best = advice && !pos.over ? uciToSan(pos.fen, advice.pv, 1)[0] : undefined;

  return (
    <>
      <div className="crumbs"><a href="#/game">All games</a><span>{info.result.replace('1/2-1/2', '½-½')}{info.date && `, ${info.date}`} {info.link && <a href={info.link} target="_blank" rel="noreferrer">See the original</a>}</span></div>
      {note && <p className="info">{note}</p>}
      <div className="trainer review">
        <div>
          {bar(other)}
          <div className="with-bar">
            <div className={`evalbar ${side}`} role="img" aria-label={top ? `Evaluation ${formatEval(top as Eval)}` : 'No evaluation'}><i style={{ height: `${chance}%` }} /></div>
            <Board fen={pos.fen} side={side} movable="both" lastMove={pos.last} shapes={shapes} badge={move ? { square: line.squares[now - 1][1], className: `c-${move.cls}`, text: GLYPH[move.cls] } : null}
              onMove={play} />
          </div>
          {bar(side)}
          <div className="board-foot"><span>{opening ? <><b>{opening.eco}</b> {opening.name}</> : ''}</span>
            <span className="nav-moves"><button aria-label="First move" disabled={!at} onClick={() => jump(0)}>«</button><button aria-label="Previous move" disabled={!now} onClick={back}>←</button>
              <button aria-label="Next move" disabled={mine ? own.shown >= own.moves.length : at >= n} onClick={forward}>→</button><button aria-label="Last move" disabled={at >= n} onClick={() => jump(n)}>»</button></span></div>
        </div>
        <section className="coach">
          <header><h1 className="game-title">{info.white.name} against {info.black.name}</h1></header>
          <div className="verdict" aria-live="polite">
            {mine && <div className="own-line"><b>Your own line</b>{own.moves.map((m, i) => {
              const c = checked?.line.sans[at + i] === m && checked.line.fens[at + i + 1] === line.fens[at + i + 1] ? checked.rated.moves[at + i].cls : null;
              return <button key={i} className={i + 1 === own.shown ? 'at' : ''} aria-label={`${m}${c ? `, ${LABEL[c]}` : ''}`} onClick={() => setOwn({ ...own, shown: i + 1 })}>{c && <span className={`mark c-${c}`} aria-hidden="true">{GLYPH[c]}</span>}{i === 0 || (game.offset + at + i) % 2 === 0 ? numbered([m], game.offset + at + i) : m}</button>;
            })}</div>}
            {mine && !move ? <><h2>{numbered(tried.slice(-1), ply - 1)}</h2><p>{err ? 'This move could not be checked.' : 'Stockfish is checking your move.'}</p></>
              : move ? <><h2><span className={`mark c-${move.cls}`} aria-hidden="true">{GLYPH[move.cls]}</span>{numbered([line.sans[now - 1]], ply - 1)} <span className="muted">{LABEL[move.cls]}</span></h2><Why c={comment(verdicts!.line, verdicts!.rated, verdicts!.evals, now - 1)} bad={['inaccuracy', 'mistake', 'blunder'].includes(move.cls)} />
                {own.shown === 1 && game.sans[at] && <p className="muted">In the game, {numbered([game.sans[at]], game.offset + at)} was played ({LABEL[rated.moves[at].cls].toLowerCase()}).</p>}</>
                : <><h2>Ready to look through</h2><p>Step through the moves, or go straight to the key moments. Move a piece on the board at any point to try your own move. It is rated and explained like the moves of the game.</p></>}
            <div className="row">
              {mine ? <button className="primary" onClick={() => jump(at)}>Back to the game</button> : <button className="primary" disabled={!nextKey} onClick={() => jump(nextKey!)}>Next key moment</button>}
              <button disabled={!best || (mine && !verdicts)} onClick={() => play(best!)}>{best && !(mine && !verdicts) ? `Best ${now ? 'reply' : 'move'}: ${best}` : 'Best reply'}</button>
              <button onClick={() => setSide(other)}>Flip board</button>
              <button aria-pressed={live} onClick={() => setLive(!live)}>Live engine {live ? 'on' : 'off'}</button>
            </div>
          </div>
          <Graph rated={rated} game={game} evals={evals} at={at} onPick={jump} />
          {err && <p className="error">{err}</p>}
          <ul className="engine-lines">{list.length ? list.map((l, i) => <li key={i}><b>{formatEval(l as Eval)}</b> {numbered(uciToSan(pos.fen, l.pv, 7), ply)}</li>) : <li>{pos.over || (at === n && !mine) ? 'The game is over.' : 'Stockfish is thinking.'}</li>}
            <li className="muted">{review.full ? 'Stockfish 19, full strength' : 'Stockfish 19, small'}{top && `, depth ${lines[0]?.depth ?? review.depth}`}</li></ul>
          <Moves game={game} rated={rated} at={at} onPick={jump} />
          {(!review.full || review.depth < 20) && <div className="row"><button onClick={() => redo(review.full ? 20 : Math.max(16, prefs.depth))}>{review.full ? 'Review again, deeper' : 'Review again at full strength'}</button></div>}
        </section>
        <Summary rated={rated} info={info} onPick={jump} at={at} />
      </div>
    </>
  );
}

/** What a move does or what is wrong with it, what was better, and the two lines that show it. */
function Why({ c, bad }: { c: Commentary; bad: boolean }) {
  return (
    <>
      <p>{c.why}</p>
      {c.better && <p>{c.better}</p>}
      {(c.played || c.best) && <dl className="why-lines">
        {c.played && <div className={bad ? 'after' : ''}><dt>After the move</dt><dd>{c.played}</dd></div>}
        {c.best && <div className="instead"><dt>Better</dt><dd>{c.best}</dd></div>}
      </dl>}
    </>
  );
}

function Summary({ rated, info, onPick, at }: { rated: Rated; info: GameInfo; onPick: (i: number) => void; at: number }) {
  const count = (cls: MoveClass, white: boolean) => rated.moves.flatMap((m, i) => (m.cls === cls && m.white === white ? [i + 1] : []));
  const cell = (cls: MoveClass, white: boolean) => {
    const all = count(cls, white);
    return <td className="num">{all.length ? <button aria-label={`${white ? 'White' : 'Black'}: ${all.length} ${LABEL[cls]}. Show the next one`} onClick={() => onPick(all.find((i) => i > at) ?? all[0])}>{all.length}</button> : <span className="muted">0</span>}</td>;
  };
  const acc = (s: Side) => (rated.accuracy[s] === null ? 'n/a' : `${rated.accuracy[s]!.toFixed(1)}%`);
  return (
    <table className="summary">
      <thead><tr><th /><th className="num">{info.white.name}</th><th className="num">{info.black.name}</th></tr></thead>
      <tbody>
        <tr className="big"><th scope="row">Accuracy</th><td className="num">{acc('white')}</td><td className="num">{acc('black')}</td></tr>
        {rated.rating.white && rated.rating.black && <tr><th scope="row">Played like<small>A rough guess from one game</small></th><td className="num">{rated.rating.white}</td><td className="num">{rated.rating.black}</td></tr>}
        {CLASSES.filter((c) => rated.moves.some((m) => m.cls === c)).map((c) => <tr key={c}><th scope="row"><span className={`mark c-${c}`} aria-hidden="true">{GLYPH[c]}</span>{LABEL[c]}</th>{cell(c, true)}{cell(c, false)}</tr>)}
      </tbody>
    </table>
  );
}

function Moves({ game, rated, at, onPick }: { game: ParsedGame; rated: Rated; at: number; onPick: (i: number) => void }) {
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const b = box.current?.querySelector<HTMLElement>('.at'), o = box.current;
    if (o && b) o.scrollTop = b.offsetTop - o.clientHeight / 2;
  }, [at]);
  const skip = game.offset % 2, rows = Math.ceil((game.sans.length + skip) / 2);
  return (
    <ol className="game-moves" aria-label="Moves" ref={box}>{Array.from({ length: rows }, (_, r) => (
      <li key={r}><span>{(game.offset - skip) / 2 + r + 1}.</span>{[2 * r - skip, 2 * r + 1 - skip].map((i) => (game.sans[i] === undefined || i < 0 ? <span key={i} /> : (
        <button key={i} className={i + 1 === at ? 'at' : ''} aria-label={`${game.sans[i]}, ${LABEL[rated.moves[i].cls]}`} onClick={() => onPick(i + 1)}><span className={`mark c-${rated.moves[i].cls}`} aria-hidden="true">{GLYPH[rated.moves[i].cls]}</span>{game.sans[i]}</button>)))}</li>
    ))}</ol>
  );
}

/** White's winning chances through the game. */
function Graph({ rated, game, evals, at, onPick }: { rated: Rated; game: ParsedGame; evals: SavedLine[][]; at: number; onPick: (i: number) => void }) {
  const [over, setOver] = useState<number | null>(null);
  const n = rated.chances.length - 1, W = 600, H = 120;
  const x = (i: number) => (i / n) * W, y = (c: number) => H - (c / 100) * H;
  const line = rated.chances.map((c, i) => `${x(i).toFixed(1)},${y(c).toFixed(1)}`).join(' L');
  const point = (e: PointerEvent) => { const b = e.currentTarget.getBoundingClientRect(); return Math.max(0, Math.min(n, Math.round(((e.clientX - b.left) / b.width) * n))); };
  const show = over ?? at, e = evals[show]?.[0];
  return (
    <figure className="graph">
      <figcaption><span>White's winning chances</span><span>{show ? numbered([game.sans[show - 1]], game.offset + show - 1) : 'Start'}: {Math.round(rated.chances[show])}%{e && ` (${formatEval(e as Eval)})`}</span></figcaption>
      <div role="slider" tabIndex={0} aria-label="Position in the game" aria-valuemin={0} aria-valuemax={n} aria-valuenow={at} aria-valuetext={`${at ? game.sans[at - 1] : 'Start'}, White ${Math.round(rated.chances[at])}%`}
        onPointerMove={(ev) => setOver(point(ev))} onPointerLeave={() => setOver(null)} onPointerDown={(ev) => onPick(point(ev))}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <path className="area" d={`M0,${H} L${line} L${W},${H} Z`} /><line className="mid" x1="0" x2={W} y1={H / 2} y2={H / 2} /><path className="curve" d={`M${line}`} />
          <line className="cursor" x1={x(at)} x2={x(at)} y1="0" y2={H} />{over !== null && <line className="hover" x1={x(over)} x2={x(over)} y1="0" y2={H} />}
        </svg>
        {rated.moves.map((m, i) => ['brilliant', 'great', 'mistake', 'blunder'].includes(m.cls) && <i key={i} className={`c-${m.cls}`} style={{ left: `${((i + 1) / n) * 100}%`, top: `${100 - rated.chances[i + 1]}%` }} />)}
      </div>
    </figure>
  );
}
