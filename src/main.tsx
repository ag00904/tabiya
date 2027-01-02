import { Component, StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/schibsted-grotesk';
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { startCloud } from './cloud';
import { loadLibrary } from './data';
import { finishLichess } from './lichess';
import { dueLines, field, useData } from './store';
import { startClickSounds } from './sound';
import { AccountMenu, Empty, SoundButton, useRoute } from './ui';
import { Analysis } from './pages/Analysis';
import { CoursePage, Courses, Opening, Openings } from './pages/Library';
import { GameReview } from './pages/GameReview';
import { Create, Home, Settings } from './pages/Misc';
import { PlanPage, Review } from './pages/Review';
import { Trouble } from './pages/Trouble';
import { Practice, Puzzles, resolveLine, Train } from './pages/Train';

const NAV: [string, string][] = [['plan', 'My course'], ['game', 'Game review'], ['review', 'Opening check'], ['courses', 'Courses'], ['openings', 'Openings'], ['puzzles', 'Puzzles'], ['analysis', 'Analysis']];

/** On phones these sit at the bottom of the screen, where the thumb is. The rest is under More. */
const TABS = ['plan', 'game', 'courses', 'puzzles'];
const ICONS: Record<string, string> = {
  plan: 'M5 21V4h11l-2 4 2 4H5', game: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13m4.8 11.3L21 21', courses: 'M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4zm16 0h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z',
  puzzles: 'M12 3l2.6 5.6 6 .7-4.4 4.1 1.2 6L12 16.4 6.6 19.4l1.2-6L3.4 9.3l6-.7z', more: 'M5 12h.01M12 12h.01M19 12h.01',
};
const Icon = ({ id }: { id: string }) => <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth={id === 'more' ? 3.5 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[id]} /></svg>;
function PhoneNav({ page }: { page: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setOpen(false);
    const close = () => setOpen(false);
    addEventListener('hashchange', close);
    return () => removeEventListener('hashchange', close);
  }, [page]);
  const at = { course: 'courses', train: 'courses', trouble: 'puzzles', opening: 'openings' }[page] ?? page;
  const rest = [...NAV.filter(([id]) => !TABS.includes(id)), ['trouble', 'Trouble spots'], ['settings', 'Settings']];
  return (
    <nav className="phone-nav" aria-label="Phone">
      {open && <div className="sheet">{rest.map(([id, label]) => <a key={id} href={`#/${id}`} aria-current={at === id ? 'page' : undefined}>{label}</a>)}</div>}
      {TABS.map((id) => <a key={id} href={`#/${id}`} aria-current={at === id ? 'page' : undefined}><Icon id={id} />{NAV.find(([x]) => x === id)![1]}</a>)}
      <button aria-expanded={open} className={rest.some(([id]) => id === at) ? 'here' : ''} onClick={() => setOpen(!open)}><Icon id="more" />More</button>
    </nav>
  );
}

function App() {
  const { parts: [page = '', arg = ''], query } = useRoute();
  const data = useData();
  const theme = field('theme', data);
  useEffect(() => { if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme]);
  const due = dueLines(data).filter(resolveLine).length;
  const key = page === 'game' ? page : location.hash; // a game review changes its own address while it runs
  const view = page === '' ? <Home /> : page === 'openings' ? <Openings /> : page === 'opening' ? <Opening key={key} id={arg} query={query} />
    : page === 'courses' ? <Courses /> : page === 'course' ? <CoursePage key={arg} id={arg} /> : page === 'train' ? <Train key={key} courseId={arg} query={query} />
    : page === 'practice' ? <Practice /> : page === 'puzzles' ? <Puzzles /> : page === 'trouble' ? <Trouble /> : page === 'review' ? <Review query={query} /> : page === 'game' ? <GameReview query={query} /> : page === 'plan' ? <PlanPage />
    : page === 'analysis' ? <Analysis key={key} query={query} /> : page === 'create' ? <Create /> : page === 'settings' ? <Settings />
    : <Empty title="Page not found"><a className="button" href="#/">Home</a></Empty>;
  return (
    <>
      <header className="top">
        <a className="logo" href="#/">Tabiya</a>
        <nav aria-label="Main">{NAV.map(([id, label]) => <a key={id} href={`#/${id}`} aria-current={page === id || (id === 'courses' && page === 'course') || (id === 'openings' && page === 'opening') ? 'page' : undefined}>{label}</a>)}</nav>
        <div className="top-right">{due > 0 && <a className="due" href="#/practice">{due} due</a>}<SoundButton /><a href="#/settings">Settings</a><AccountMenu /></div>
      </header>
      <main><Boundary key={key}>{view}</Boundary></main>
      <PhoneNav page={page} />
      <footer>Not affiliated with chess.com. Free software under the GPL. Opening names from lichess, engine by Stockfish.</footer>
    </>
  );
}

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <Empty title="This page hit a problem"><p>{this.state.error.message}</p><a className="button" href="#/">Home</a></Empty> : this.props.children; }
}

function Boot() {
  const [state, set] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => { Promise.all([loadLibrary(), finishLichess().catch(() => null)]).then(() => { set('ready'); void startCloud(); }, () => set('failed')); }, []);
  if (state === 'ready') return <App />;
  return <main>{state === 'loading' ? <p className="muted loading">Loading openings</p> : <Empty title="The openings did not load"><button className="primary" onClick={() => location.reload()}>Try again</button></Empty>}</main>;
}
startClickSounds();
// Lets the site be installed like an app and open without a connection. It works the same without this.
if (import.meta.env.PROD && 'serviceWorker' in navigator) addEventListener('load', () => {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  void navigator.serviceWorker.ready.then((r) => r.active?.postMessage({ files: performance.getEntriesByType('resource').map((x) => x.name.split('#')[0]).filter((u) => u.includes('/assets/')) }));
});
createRoot(document.getElementById('root')!).render(<StrictMode><Boot /></StrictMode>);
