import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../supabase';
import { useAuth } from '../auth';
import type { Game } from '../types';
import {
  errorMessage, formatCoins, formatOdds, formatTime, fromLocalInput, outcomeLabel, sortOutcomes, toLocalInput,
} from '../util';
import ConfirmDialog from '../components/ConfirmDialog';
import { Empty, ErrorState, Loading } from '../components/States';

/* Hiding this page is only cosmetic: every admin RPC checks the admins table itself. */
export default function Admin() {
  const { isAdmin } = useAuth();
  const [tab, setTab] = useState<'games' | 'users'>('games');

  if (!isAdmin) {
    return (
      <section className="content narrow">
        <Empty title="Not authorized">This page is for admins only.</Empty>
      </section>
    );
  }

  return (
    <section className="content narrow">
      <h1 className="page-title">Admin</h1>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'games'} className={`tab${tab === 'games' ? ' active' : ''}`}
          onClick={() => setTab('games')}>Games</button>
        <button role="tab" aria-selected={tab === 'users'} className={`tab${tab === 'users' ? ' active' : ''}`}
          onClick={() => setTab('users')}>Users</button>
      </div>
      {tab === 'games' ? <GamesAdmin /> : <UsersAdmin />}
    </section>
  );
}

/* ------------------------------------------------------------------ Games */

type GameFilter = 'upcoming' | 'awaiting' | 'finished';

function gameState(g: Game): GameFilter {
  if (g.status !== 'scheduled') return 'finished';
  return new Date(g.starts_at) > new Date() ? 'upcoming' : 'awaiting';
}

function GamesAdmin() {
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<GameFilter>('upcoming');
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    const { data, error } = await supabase
      .from('games')
      .select('id, sport, league, home_team, away_team, starts_at, status, home_score, away_score, outcomes(id, game_id, kind, odds)')
      .order('starts_at', { ascending: true });
    if (error) setError(errorMessage(error));
    else setGames(data as Game[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = (games ?? []).filter((g) => gameState(g) === filter);
  if (filter === 'finished') shown.reverse();
  const count = (f: GameFilter) => (games ?? []).filter((g) => gameState(g) === f).length;

  return (
    <>
      {adding ? (
        <GameForm onDone={() => { setAdding(false); void load(); }} onCancel={() => setAdding(false)} />
      ) : (
        <button className="btn btn-primary btn-block add-btn" onClick={() => setAdding(true)}>Add game</button>
      )}

      <div className="tabs tabs-secondary" role="tablist">
        {([['upcoming', 'Upcoming'], ['awaiting', 'Needs result'], ['finished', 'Finished']] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={filter === k} className={`tab${filter === k ? ' active' : ''}`}
            onClick={() => setFilter(k)}>
            {label}
            {games && <span className="tab-count">{count(k)}</span>}
          </button>
        ))}
      </div>

      {error && <ErrorState message={error} onRetry={load} />}
      {!error && !games && <Loading label="Loading games…" />}
      {!error && games && shown.length === 0 && <Empty title="No games here" />}

      <ul className="list">
        {shown.map((g) => <AdminGameCard key={g.id} game={g} onChanged={load} />)}
      </ul>
    </>
  );
}

function oddsOf(g: Game, kind: 'home' | 'away' | 'draw') {
  return g.outcomes.find((o) => o.kind === kind)?.odds;
}

function validOdds(s: string) {
  const n = Number(s);
  return s.trim() !== '' && Number.isFinite(n) && n > 1 && n <= 1000 && /^\d+(\.\d{1,2})?$/.test(s.trim());
}

function GameForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ sport: '', league: '', home: '', away: '', start: '', homeOdds: '', awayOdds: '', drawOdds: '' });
  const [offerDraw, setOfferDraw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!validOdds(f.homeOdds) || !validOdds(f.awayOdds) || (offerDraw && !validOdds(f.drawOdds))) {
      setError('Odds must be greater than 1 with at most 2 decimals (for example 1.85).');
      return;
    }
    if (!f.start || new Date(f.start) <= new Date()) {
      setError('Start time must be in the future.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc('create_game', {
      p_sport: f.sport, p_league: f.league, p_home_team: f.home, p_away_team: f.away,
      p_starts_at: fromLocalInput(f.start),
      p_home_odds: Number(f.homeOdds), p_away_odds: Number(f.awayOdds),
      p_draw_odds: offerDraw ? Number(f.drawOdds) : null,
    });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onDone();
  }

  return (
    <form className="card form" onSubmit={submit}>
      <h2 className="card-title">Add game</h2>
      <div className="grid-2">
        <label className="field"><span>Sport</span><input required maxLength={50} value={f.sport} onChange={set('sport')} placeholder="Football" /></label>
        <label className="field"><span>League</span><input required maxLength={80} value={f.league} onChange={set('league')} placeholder="Premier League" /></label>
        <label className="field"><span>Home team</span><input required maxLength={80} value={f.home} onChange={set('home')} /></label>
        <label className="field"><span>Away team</span><input required maxLength={80} value={f.away} onChange={set('away')} /></label>
      </div>
      <label className="field"><span>Start time (your local time)</span><input type="datetime-local" required value={f.start} onChange={set('start')} /></label>
      <div className="grid-3">
        <label className="field"><span>Home odds</span><input inputMode="decimal" required value={f.homeOdds} onChange={set('homeOdds')} placeholder="1.85" /></label>
        <label className="field"><span>Away odds</span><input inputMode="decimal" required value={f.awayOdds} onChange={set('awayOdds')} placeholder="2.10" /></label>
        {offerDraw && (
          <label className="field"><span>Draw odds</span><input inputMode="decimal" required value={f.drawOdds} onChange={set('drawOdds')} placeholder="3.20" /></label>
        )}
      </div>
      <label className="check">
        <input type="checkbox" checked={offerDraw} onChange={(e) => setOfferDraw(e.target.checked)} />
        <span>Offer a Draw outcome</span>
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Add game'}</button>
      </div>
    </form>
  );
}

function AdminGameCard({ game: g, onChanged }: { game: Game; onChanged: () => void }) {
  const state = gameState(g);
  const [mode, setMode] = useState<'view' | 'edit' | 'settle'>('view');
  const [dialog, setDialog] = useState<'void' | 'settle' | null>(null);
  const [score, setScore] = useState({ home: '', away: '' });
  const [scoreError, setScoreError] = useState<string | null>(null);
  const hasDraw = g.outcomes.some((o) => o.kind === 'draw');

  const h = Number(score.home);
  const a = Number(score.away);
  const resultText =
    h > a ? `${g.home_team} win.` : a > h ? `${g.away_team} win.`
      : hasDraw ? 'Draw. Bets on Draw win.' : 'Tie. Draw was not offered, so all bets will be refunded.';

  function startSettle(e: FormEvent) {
    e.preventDefault();
    if (!/^\d+$/.test(score.home) || !/^\d+$/.test(score.away)) {
      setScoreError('Enter both scores as whole numbers.');
      return;
    }
    setScoreError(null);
    setDialog('settle');
  }

  return (
    <li className="card">
      <div className="card-meta">
        <span>{g.sport} · {g.league}</span>
        <span className={`badge badge-${g.status === 'scheduled' ? state : g.status}`}>
          {g.status === 'scheduled' ? (state === 'upcoming' ? 'open' : 'needs result') : g.status}
        </span>
      </div>
      <p className="matchup">
        <span>{g.home_team}</span>
        <span className="vs">{g.status === 'settled' ? `${g.home_score}–${g.away_score}` : 'vs'}</span>
        <span>{g.away_team}</span>
      </p>
      <p className="muted small">{formatTime(g.starts_at)}</p>
      <p className="odds-line">
        {sortOutcomes(g.outcomes).map((o) => (
          <span key={o.id}>{outcomeLabel(g, o.kind)} <strong>{formatOdds(o.odds)}</strong></span>
        ))}
      </p>

      {mode === 'view' && g.status === 'scheduled' && (
        <div className="actions">
          {state === 'upcoming' && <button className="btn btn-secondary" onClick={() => setMode('edit')}>Edit</button>}
          {state === 'awaiting' && <button className="btn btn-primary" onClick={() => setMode('settle')}>Enter result</button>}
          <button className="btn btn-danger-ghost" onClick={() => setDialog('void')}>Void</button>
        </div>
      )}

      {mode === 'edit' && <EditGame game={g} onDone={() => { setMode('view'); onChanged(); }} onCancel={() => setMode('view')} />}

      {mode === 'settle' && (
        <form className="form" onSubmit={startSettle}>
          <div className="grid-2">
            <label className="field"><span>{g.home_team}</span>
              <input inputMode="numeric" required value={score.home} onChange={(e) => setScore({ ...score, home: e.target.value.replace(/\D/g, '') })} />
            </label>
            <label className="field"><span>{g.away_team}</span>
              <input inputMode="numeric" required value={score.away} onChange={(e) => setScore({ ...score, away: e.target.value.replace(/\D/g, '') })} />
            </label>
          </div>
          {scoreError && <p className="error-text" role="alert">{scoreError}</p>}
          <div className="actions">
            <button type="button" className="btn btn-secondary" onClick={() => setMode('view')}>Cancel</button>
            <button className="btn btn-primary">Settle</button>
          </div>
        </form>
      )}

      {dialog === 'settle' && (
        <ConfirmDialog title="Settle game?" confirmLabel="Settle game" onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { error } = await supabase.rpc('settle_game', { p_game_id: g.id, p_home_score: h, p_away_score: a });
            if (error) throw error;
            setMode('view');
            onChanged();
          }}>
          <p>{g.home_team} {h}–{a} {g.away_team}</p>
          <p className="muted">{resultText} This can't be undone.</p>
        </ConfirmDialog>
      )}

      {dialog === 'void' && (
        <ConfirmDialog title="Void game?" confirmLabel="Void and refund" danger onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { error } = await supabase.rpc('void_game', { p_game_id: g.id });
            if (error) throw error;
            onChanged();
          }}>
          <p>{g.home_team} vs {g.away_team}</p>
          <p className="muted">All bets on this game will be refunded. This can't be undone.</p>
        </ConfirmDialog>
      )}
    </li>
  );
}

function EditGame({ game: g, onDone, onCancel }: { game: Game; onDone: () => void; onCancel: () => void }) {
  const hasDraw = g.outcomes.some((o) => o.kind === 'draw');
  const [f, setF] = useState({
    start: toLocalInput(g.starts_at),
    home: formatOdds(oddsOf(g, 'home') ?? 0),
    away: formatOdds(oddsOf(g, 'away') ?? 0),
    draw: hasDraw ? formatOdds(oddsOf(g, 'draw') ?? 0) : '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!validOdds(f.home) || !validOdds(f.away) || (hasDraw && !validOdds(f.draw))) {
      setError('Odds must be greater than 1 with at most 2 decimals.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc('update_game', {
      p_game_id: g.id, p_starts_at: fromLocalInput(f.start),
      p_home_odds: Number(f.home), p_away_odds: Number(f.away), p_draw_odds: hasDraw ? Number(f.draw) : null,
    });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onDone();
  }

  return (
    <form className="form" onSubmit={submit}>
      <label className="field"><span>Start time (your local time)</span>
        <input type="datetime-local" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
      </label>
      <div className="grid-3">
        <label className="field"><span>Home odds</span><input inputMode="decimal" required value={f.home} onChange={(e) => setF({ ...f, home: e.target.value })} /></label>
        <label className="field"><span>Away odds</span><input inputMode="decimal" required value={f.away} onChange={(e) => setF({ ...f, away: e.target.value })} /></label>
        {hasDraw && <label className="field"><span>Draw odds</span><input inputMode="decimal" required value={f.draw} onChange={(e) => setF({ ...f, draw: e.target.value })} /></label>}
      </div>
      <p className="muted small">Existing bets keep the odds they were placed at.</p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ Users */

interface AdminUser {
  id: string;
  username: string;
  email: string;
  balance: number;
  is_admin: boolean;
}

function UsersAdmin() {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setError(null);
    const { data, error } = await supabase.rpc('admin_list_users');
    if (error) setError(errorMessage(error));
    else setUsers(data as AdminUser[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const q = query.trim().toLowerCase();
  const shown = (users ?? []).filter((u) => !q || u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));

  return (
    <>
      <label className="field">
        <span>Search users</span>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Username or email" />
      </label>
      {error && <ErrorState message={error} onRetry={load} />}
      {!error && !users && <Loading label="Loading users…" />}
      {!error && users && shown.length === 0 && <Empty title="No users found" />}
      <ul className="list">
        {shown.map((u) => <UserCard key={u.id} user={u} onChanged={load} />)}
      </ul>
    </>
  );
}

function UserCard({ user: u, onChanged }: { user: AdminUser; onChanged: () => void }) {
  const { profile, refreshProfile } = useAuth();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const n = /^-?\d+$/.test(amount.trim()) ? parseInt(amount.trim(), 10) : NaN;

  function review(e: FormEvent) {
    e.preventDefault();
    if (!Number.isSafeInteger(n) || n === 0) return setFormError('Enter a whole number, for example 500 or -200.');
    if (!reason.trim()) return setFormError('A reason is required.');
    if (u.balance + n < 0) return setFormError(`Balance can't go below zero. Current balance is ${formatCoins(u.balance)}.`);
    setFormError(null);
    setConfirming(true);
  }

  return (
    <li className="card">
      <div className="user-row">
        <div className="user-info">
          <p className="user-name">
            {u.username} {u.is_admin && <span className="badge badge-admin">admin</span>}
          </p>
          <p className="muted small user-email">{u.email}</p>
        </div>
        <p className="user-balance">{formatCoins(u.balance)}</p>
      </div>

      {!open && <div className="actions"><button className="btn btn-secondary" onClick={() => setOpen(true)}>Adjust balance</button></div>}

      {open && (
        <form className="form" onSubmit={review}>
          <div className="grid-2">
            <label className="field"><span>Amount (+/−)</span>
              <input inputMode="text" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="500 or -200" />
            </label>
            <label className="field"><span>Reason (required)</span>
              <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
            </label>
          </div>
          {formError && <p className="error-text" role="alert">{formError}</p>}
          <div className="actions">
            <button type="button" className="btn btn-secondary" onClick={() => { setOpen(false); setFormError(null); }}>Cancel</button>
            <button className="btn btn-primary">Review</button>
          </div>
        </form>
      )}

      {confirming && (
        <ConfirmDialog title="Adjust balance?" confirmLabel="Confirm adjustment" onClose={() => setConfirming(false)}
          onConfirm={async () => {
            const { error } = await supabase.rpc('adjust_balance', { p_user_id: u.id, p_amount: n, p_reason: reason.trim() });
            if (error) throw error;
            setOpen(false);
            setAmount('');
            setReason('');
            if (u.id === profile?.id) await refreshProfile();
            onChanged();
          }}>
          <p>{n > 0 ? 'Add' : 'Remove'} {formatCoins(Math.abs(n))} coins {n > 0 ? 'to' : 'from'} {u.username}.</p>
          <p className="muted">New balance: {formatCoins(u.balance + n)}. Reason: “{reason.trim()}”</p>
        </ConfirmDialog>
      )}
    </li>
  );
}
