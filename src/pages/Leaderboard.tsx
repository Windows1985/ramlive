import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../supabase';
import { useAuth } from '../auth';
import { errorMessage, formatCoins } from '../util';
import { Empty, ErrorState, Loading } from '../components/States';
import CountUp from '../juice/CountUp';

interface Row {
  username: string;
  balance: number;
}

export default function Leaderboard() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const { data, error } = await supabase.rpc('get_leaderboard');
    if (error) setError(errorMessage(error));
    else setRows(data as Row[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="content narrow">
      <h1 className="page-title">Leaderboard</h1>
      <p className="muted page-sub">Top 100 by coin balance.</p>
      {error && <ErrorState message={error} onRetry={load} />}
      {!error && !rows && <Loading label="Loading leaderboard…" />}
      {!error && rows && rows.length === 0 && <Empty title="No players yet" />}
      {rows && rows.length > 0 && (
        <ol className="board">
          {rows.map((r, i) => (
            <li key={r.username} className={`board-row card-enter${r.username === profile?.username ? ' me' : ''}${i < 3 ? ` podium podium-${i + 1}` : ''}`}
              style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}>
              <span className="rank">{i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
              <span className="board-name">{r.username}{r.username === profile?.username ? ' (you)' : ''}</span>
              <span className="board-balance"><CountUp value={r.balance} start={0} format={formatCoins} duration={900} /></span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
