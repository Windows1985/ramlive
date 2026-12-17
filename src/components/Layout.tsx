import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { supabase } from '../supabase';
import { formatCoins } from '../util';
import CountUp from '../juice/CountUp';
import { RevealOverlay, useResults } from '../juice/Results';
import { isMuted, onMuteChange, setMuted, sfx } from '../juice/audio';

const icons = {
  games: 'M4 5h16v14H4z M4 12h16 M12 5v14',
  bets: 'M7 3h10v18l-5-3-5 3z',
  board: 'M5 20V10 M12 20V4 M19 20v-7',
  admin: 'M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z',
};

function Icon({ d }: { d: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export default function Layout() {
  const { profile, isAdmin } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [muted, setMutedState] = useState(isMuted());
  const location = useLocation();
  const { queue, held, ready, markSeen } = useResults(profile?.id);
  useEffect(() => onMuteChange(setMutedState), []);

  const links = [
    { to: '/', label: 'Games', icon: icons.games, end: true },
    { to: '/bets', label: 'My Bets', icon: icons.bets },
    { to: '/leaderboard', label: 'Leaderboard', icon: icons.board },
    ...(isAdmin ? [{ to: '/admin', label: 'Admin', icon: icons.admin }] : []),
  ];

  async function signOut() {
    setSigningOut(true);
    await supabase.auth.signOut();
    setSigningOut(false);
  }

  return (
    <div className="app">
      <header className="header">
        <div className="header-inner">
          <span className="brand">RamLive</span>
          <nav className="top-nav" aria-label="Main">
            {links.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end} className="top-link">
                {l.label}
              </NavLink>
            ))}
          </nav>
          <div className="header-right">
            <div className="balance" aria-label="Coin balance">
              <span className="coin" aria-hidden="true" />
              <span className="balance-value">
                {profile && ready ? <CountUp value={Math.max(0, profile.balance - held)} format={formatCoins} /> : '—'}
              </span>
            </div>
            <button className="btn btn-ghost btn-small sound-toggle" aria-pressed={!muted}
              aria-label={muted ? 'Sound off' : 'Sound on'} title={muted ? 'Sound off' : 'Sound on'}
              onClick={() => { setMuted(!muted); if (muted) sfx.tick(); }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 9h4l5-4v14l-5-4H4z" />
                {muted ? <path d="M17 9l5 6 M22 9l-5 6" /> : <path d="M16.5 8.5a5 5 0 0 1 0 7 M19 6a8.5 8.5 0 0 1 0 12" />}
              </svg>
            </button>
            <button className="btn btn-ghost btn-small" onClick={signOut} disabled={signingOut}>
              {signingOut ? 'Logging out…' : 'Log out'}
            </button>
          </div>
        </div>
      </header>

      <main className="main">
        <div className="page-enter" key={location.pathname}>
          <Outlet />
        </div>
      </main>
      {queue.length > 0 && <RevealOverlay queue={queue} markSeen={markSeen} />}

      <nav className="bottom-nav" aria-label="Main">
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end} className="bottom-link">
            <Icon d={l.icon} />
            <span>{l.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
