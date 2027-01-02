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
createRoot(document.getElementById('root')!).render(<StrictMode><Boot /></StrictMode>);
