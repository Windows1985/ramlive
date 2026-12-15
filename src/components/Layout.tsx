import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth';
import { supabase } from '../supabase';
import { formatCoins } from '../util';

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
              <span className="balance-value">{profile ? formatCoins(profile.balance) : '—'}</span>
            </div>
            <button className="btn btn-ghost btn-small" onClick={signOut} disabled={signingOut}>
              {signingOut ? 'Logging out…' : 'Log out'}
            </button>
          </div>
        </div>
      </header>

      <main className="main">
        <Outlet />
      </main>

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
