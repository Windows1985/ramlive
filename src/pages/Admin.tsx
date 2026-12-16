import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../supabase';
import { useAuth } from '../auth';
import type { Game, Prop } from '../types';
import { GAME_SELECT, normalizeGames } from '../api';
import {
  chanceFromOdds, errorMessage, formatCoins, formatTime, fromLocalInput, oddsX, outcomeLabel, propLabel, sortOutcomes, toLocalInput,
} from '../util';
import ConfirmDialog from '../components/ConfirmDialog';
import OddsEditor, { readOdds, useOddsEditor } from '../components/OddsEditor';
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
  const openProps = g.props.some((p) => p.status === 'open');
  if (g.status === 'void') return 'finished';
  // A settled game still needs attention while any of its props is unsettled.
  if (g.status === 'settled') return openProps ? 'awaiting' : 'finished';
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
      .select(GAME_SELECT)
      .order('starts_at', { ascending: true });
    if (error) setError(errorMessage(error));
    else setGames(normalizeGames(data));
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

function GameForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [f, setF] = useState({ sport: '', league: '', home: '', away: '', start: '' });
  const [offerDraw, setOfferDraw] = useState(false);
  const oddsState = useOddsEditor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const { odds, error: oddsError } = readOdds(oddsState, offerDraw);
    if (!odds) {
      setError(oddsError);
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
      p_home_odds: odds.home, p_away_odds: odds.away, p_draw_odds: odds.draw,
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
      <label className="check">
        <input type="checkbox" checked={offerDraw} onChange={(e) => setOfferDraw(e.target.checked)} />
        <span>Offer a Draw outcome</span>
      </label>
      <OddsEditor state={oddsState} hasDraw={offerDraw} homeLabel={f.home.trim()} awayLabel={f.away.trim()} />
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
          <span key={o.id}>{outcomeLabel(g, o.kind)} <strong>{oddsX(o.odds)}</strong> <span className="muted">({chanceFromOdds(o.odds)}%)</span></span>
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
          {g.props.some((p) => p.status === 'open') && <p className="muted">Player props are settled separately.</p>}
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
          <p className="muted">
            All bets on this game{g.props.length ? ', including player props,' : ''} will be refunded. Parlay picks on it count as 1x. This can't be undone.
          </p>
        </ConfirmDialog>
      )}

      <PropsAdmin game={g} onChanged={onChanged} />
    </li>
  );
}

/* ------------------------------------------------------------ Player props */

const STAT_SUGGESTIONS = ['points', 'rebounds', 'assists', 'blocks', 'steals', '3-pointers made', 'goals', 'strikeouts'];

function hasStarted(g: Game) {
  return new Date(g.starts_at) <= new Date();
}

function PropsAdmin({ game: g, onChanged }: { game: Game; onChanged: () => void }) {
  const canAdd = g.status === 'scheduled' && !hasStarted(g);
  const [adding, setAdding] = useState(false);
  if (!g.props.length && !canAdd) return null;

  return (
    <section className="admin-props" aria-label="Player props">
      <div className="admin-props-head">
        <h3 className="admin-props-title">Player props</h3>
        {canAdd && !adding && <button className="btn btn-secondary btn-small" onClick={() => setAdding(true)}>Add prop</button>}
      </div>
      {adding && <PropForm game={g} onDone={() => { setAdding(false); onChanged(); }} onCancel={() => setAdding(false)} />}
      {!g.props.length && !adding && <p className="muted small">No props yet.</p>}
      {g.props.length > 0 && (
        <ul className="prop-list">
          {g.props.map((p) => <AdminPropRow key={p.id} prop={p} game={g} onChanged={onChanged} />)}
        </ul>
      )}
    </section>
  );
}

function PropForm({ game: g, onDone, onCancel }: { game: Game; onDone: () => void; onCancel: () => void }) {
  const [player, setPlayer] = useState('');
  const [stat, setStat] = useState('');
  const [threshold, setThreshold] = useState('');
  const oddsState = useOddsEditor();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = /^\d+$/.test(threshold) ? Number(threshold) : NaN;
  const listId = `stats-${g.id}`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!player.trim() || !stat.trim()) return setError('Enter the player and the stat.');
    if (!(n >= 1)) return setError('The number must be a whole number of 1 or more.');
    const { odds, error: oddsError } = readOdds(oddsState, false);
    if (!odds) return setError(oddsError);
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc('create_prop', {
      p_game_id: g.id, p_player: player.trim(), p_stat: stat.trim(), p_threshold: n,
      p_yes_odds: odds.home, p_no_odds: odds.away,
    });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onDone();
  }

  return (
    <form className="form prop-form" onSubmit={submit}>
      <label className="field"><span>Player</span>
        <input required maxLength={80} value={player} onChange={(e) => setPlayer(e.target.value)} placeholder="J. Smith" />
      </label>
      <div className="grid-2">
        <label className="field"><span>Stat</span>
          <input required maxLength={40} list={listId} value={stat} onChange={(e) => setStat(e.target.value)} placeholder="rebounds" />
          <datalist id={listId}>{STAT_SUGGESTIONS.map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        <label className="field"><span>At least</span>
          <input inputMode="numeric" required value={threshold} placeholder="10"
            onChange={(e) => setThreshold(e.target.value.replace(/\D/g, '').slice(0, 4))} />
        </label>
      </div>
      <p className="prop-preview">
        {player.trim() && stat.trim() && n >= 1
          ? <>Bet: <strong>{propLabel({ player: player.trim(), stat: stat.trim(), threshold: n })}</strong>? Yes or No.</>
          : <span className="muted">Example: J. Smith: 10+ rebounds. Yes wins if he gets 10 or more.</span>}
      </p>
      <OddsEditor state={oddsState} hasDraw={false} homeLabel="Yes" awayLabel="No" />
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Add prop'}</button>
      </div>
    </form>
  );
}

function AdminPropRow({ prop: p, game: g, onChanged }: { prop: Prop; game: Game; onChanged: () => void }) {
  const started = hasStarted(g);
  const [mode, setMode] = useState<'view' | 'edit' | 'settle'>('view');
  const [dialog, setDialog] = useState<'settle' | 'void' | null>(null);
  const [value, setValue] = useState('');
  const [valueError, setValueError] = useState<string | null>(null);
  const n = Number(value);
  const open = p.status === 'open';
  const badge = !open ? p.status : started ? 'needs result' : 'open';
  const badgeClass = !open ? p.status : started ? 'awaiting' : 'upcoming';

  function startSettle(e: FormEvent) {
    e.preventDefault();
    if (!/^\d+$/.test(value)) return setValueError('Enter the final stat as a whole number.');
    setValueError(null);
    setDialog('settle');
  }

  return (
    <li className="prop">
      <div className="prop-head">
        <p className="prop-label">{propLabel(p)}</p>
        <span className={`badge badge-${badgeClass}`}>{badge}</span>
      </div>
      <p className="odds-line">
        {sortOutcomes(p.outcomes).map((o) => (
          <span key={o.id}>{outcomeLabel(g, o.kind)} <strong>{oddsX(o.odds)}</strong> <span className="muted">({chanceFromOdds(o.odds)}%)</span></span>
        ))}
      </p>
      {p.status === 'settled' && p.result_value !== null && (
        <p className="muted small">
          Final: {p.result_value} {p.stat}, so {p.result_value >= p.threshold ? 'Yes' : 'No'} won.
        </p>
      )}

      {mode === 'view' && open && g.status !== 'void' && (
        <div className="actions">
          {!started && <button className="btn btn-secondary" onClick={() => setMode('edit')}>Edit odds</button>}
          {started && <button className="btn btn-primary" onClick={() => setMode('settle')}>Enter stat</button>}
          <button className="btn btn-danger-ghost" onClick={() => setDialog('void')}>Void prop</button>
        </div>
      )}

      {mode === 'edit' && <EditPropOdds prop={p} onDone={() => { setMode('view'); onChanged(); }} onCancel={() => setMode('view')} />}

      {mode === 'settle' && (
        <form className="form" onSubmit={startSettle}>
          <label className="field"><span>{p.player}'s final {p.stat}</span>
            <input inputMode="numeric" required value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 4))} />
          </label>
          {valueError && <p className="error-text" role="alert">{valueError}</p>}
          <div className="actions">
            <button type="button" className="btn btn-secondary" onClick={() => setMode('view')}>Cancel</button>
            <button className="btn btn-primary">Settle prop</button>
          </div>
        </form>
      )}

      {dialog === 'settle' && (
        <ConfirmDialog title="Settle prop?" confirmLabel="Settle prop" onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { error } = await supabase.rpc('settle_prop', { p_prop_id: p.id, p_value: n });
            if (error) throw error;
            setMode('view');
            onChanged();
          }}>
          <p>{p.player}: {n} {p.stat}</p>
          <p className="muted">
            Needed {p.threshold}+, so <strong>{n >= p.threshold ? 'Yes' : 'No'}</strong> wins. This can't be undone.
          </p>
        </ConfirmDialog>
      )}

      {dialog === 'void' && (
        <ConfirmDialog title="Void prop?" confirmLabel="Void and refund" danger onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { error } = await supabase.rpc('void_prop', { p_prop_id: p.id });
            if (error) throw error;
            onChanged();
          }}>
          <p>{propLabel(p)}</p>
          <p className="muted">All bets on this prop will be refunded. Parlay picks on it count as 1x. This can't be undone.</p>
        </ConfirmDialog>
      )}
    </li>
  );
}

function EditPropOdds({ prop: p, onDone, onCancel }: { prop: Prop; onDone: () => void; onCancel: () => void }) {
  const yes = p.outcomes.find((o) => o.kind === 'yes')?.odds ?? 2;
  const no = p.outcomes.find((o) => o.kind === 'no')?.odds ?? 2;
  const oddsState = useOddsEditor({ home: yes, away: no });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const { odds, error: oddsError } = readOdds(oddsState, false);
    if (!odds) return setError(oddsError);
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc('update_prop', { p_prop_id: p.id, p_yes_odds: odds.home, p_no_odds: odds.away });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onDone();
  }

  return (
    <form className="form" onSubmit={submit}>
      <OddsEditor state={oddsState} hasDraw={false} homeLabel="Yes" awayLabel="No" />
      <p className="muted small">Existing bets keep the odds they were placed at.</p>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save odds'}</button>
      </div>
    </form>
  );
}

function EditGame({ game: g, onDone, onCancel }: { game: Game; onDone: () => void; onCancel: () => void }) {
  const hasDraw = g.outcomes.some((o) => o.kind === 'draw');
  const [start, setStart] = useState(toLocalInput(g.starts_at));
  const oddsState = useOddsEditor({ home: oddsOf(g, 'home') ?? 2, away: oddsOf(g, 'away') ?? 2, draw: oddsOf(g, 'draw') });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const { odds, error: oddsError } = readOdds(oddsState, hasDraw);
    if (!odds) {
      setError(oddsError);
      return;
    }
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc('update_game', {
      p_game_id: g.id, p_starts_at: fromLocalInput(start),
      p_home_odds: odds.home, p_away_odds: odds.away, p_draw_odds: odds.draw,
    });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onDone();
  }

  return (
    <form className="form" onSubmit={submit}>
      <label className="field"><span>Start time (your local time)</span>
        <input type="datetime-local" required value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      <OddsEditor state={oddsState} hasDraw={hasDraw} homeLabel={g.home_team} awayLabel={g.away_team} />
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
