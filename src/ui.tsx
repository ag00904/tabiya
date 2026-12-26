import { useEffect, useState, type ReactNode } from 'react';
import { useCloud, cloudEnabled, signIn, signOut } from './cloud';
import { getProfile } from './chesscom';
import { field, setField, useData } from './store';

export const go = (path: string) => { location.hash = path; };

export function useRoute() {
  const read = () => {
    const [path, query] = (location.hash.slice(1) || '/').split('?');
    return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(query) };
  };
  const [r, set] = useState(read);
  useEffect(() => {
    const f = () => { set(read()); window.scrollTo(0, 0); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  return r;
}

export const Meter = ({ value, max, label }: { value: number; max: number; label: string }) => (
  <div className="meter" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
    <i style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} />
  </div>
);

export const Empty = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="empty"><h2>{title}</h2>{children}</div>
);

export function GoogleButton({ label = 'Continue with Google' }: { label?: string }) {
  const [err, setErr] = useState('');
  const { ready } = useCloud();
  if (!cloudEnabled) return null;
  return (
    <>
      <button className="google" disabled={!ready} onClick={() => signIn().catch((e) => {
        const code = String(e?.code ?? '');
        if (/closed-by-user|cancelled-popup/.test(code)) return;
        setErr(/popup-blocked/.test(code) ? 'Your browser blocked the Google window. Allow pop-ups for this site and try again.'
          : /unauthorized-domain/.test(code) ? 'This web address is not on the sign-in allow list yet.' : e.message);
      })}>
        <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.6-.15-3.1-.38-4.55H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 7.1-10.4 7.1-17.65z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.45-.8-3-.8-4.6s.3-3.15.8-4.6l-7.9-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.4-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.2C6.5 42.6 14.6 48 24 48z"/></svg>
        {label}
      </button>
      {err && <p className="error" role="alert">{err}</p>}
    </>
  );
}

/** One-time link between this account and a public chess.com profile. */
export function LinkChesscom({ onLinked, button = 'Link account' }: { onLinked?: (username: string) => void; button?: string }) {
  const linked = field('chesscom', useData());
  const [name, setName] = useState(linked?.username ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <form className="link-form" onSubmit={async (e) => {
      e.preventDefault(); setErr(''); setBusy(true);
      try {
        const p = await getProfile(name);
        setField('chesscom', { username: p.username, avatar: p.avatar });
        onLinked?.(p.username);
      } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
    }}>
      <label htmlFor="cc">chess.com username</label>
      <div className="row">
        <input id="cc" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Your username" required />
        <button className="primary" disabled={busy}>{busy ? 'Checking' : button}</button>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
    </form>
  );
}

export function AccountMenu() {
  const { user, status } = useCloud();
  if (!cloudEnabled) return null;
  if (!user) return <GoogleButton label="Sign in" />;
  return (
    <details className="account">
      <summary aria-label="Account">{user.photo ? <img src={user.photo} alt="" referrerPolicy="no-referrer" /> : <span className="initial">{user.name[0]}</span>}</summary>
      <div>
        <strong>{user.name}</strong><small>{user.email}</small>
        <small>{status === 'syncing' ? 'Saving progress' : status === 'error' ? 'Could not sync. Progress is safe in this browser.' : 'Progress saved to your account'}</small>
        <button onClick={() => signOut()}>Sign out</button>
      </div>
    </details>
  );
}

let audio: AudioContext | null = null;
/** Short wooden tick for moves and a lower tone for mistakes. */
export function sound(kind: 'move' | 'wrong' | 'done') {
  if (!field('sound')) return;
  try {
    audio ??= new AudioContext();
    const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
    o.type = kind === 'move' ? 'triangle' : 'sine';
    o.frequency.setValueAtTime(kind === 'move' ? 420 : kind === 'wrong' ? 170 : 620, t);
    if (kind === 'move') o.frequency.exponentialRampToValueAtTime(140, t + 0.05);
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (kind === 'move' ? 0.07 : 0.22));
    o.connect(g).connect(audio.destination);
    o.start(t); o.stop(t + 0.25);
  } catch { /* no audio available */ }
}
