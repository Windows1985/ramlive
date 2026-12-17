import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { credited, fetchTickets, type Ticket } from '../api';
import { LegRow, detail } from '../components/TicketParts';
import { formatCoins, oddsX, outcomeLabel, propLabel } from '../util';
import CountUp from './CountUp';
import { sfx } from './audio';
import { balanceEl, confetti, flash, flyCoins, haptic, pop, reducedMotion, shake } from './fx';

const seenKey = (uid: string) => `ramlive:seen:${uid}`;

function readSeen(uid: string): Set<string> | null {
  const raw = localStorage.getItem(seenKey(uid));
  if (raw === null) return null;
  try {
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

/**
 * Settled tickets the user hasn't revealed yet. The first time on a device, existing
 * history is marked as seen so nobody gets a flood of old results.
 * `held` is the coins those tickets paid, kept back from the header until revealed.
 */
export function useResults(uid: string | undefined) {
  const [queue, setQueue] = useState<Ticket[]>([]);
  const [ready, setReady] = useState(false);
  const location = useLocation();
  const busy = useRef(false);

  const check = useCallback(async () => {
    if (!uid || busy.current) return;
    busy.current = true;
    try {
      const settled = await fetchTickets({ settledOnly: true });
      const seen = readSeen(uid);
      if (seen === null) {
        localStorage.setItem(seenKey(uid), JSON.stringify(settled.map((t) => t.id)));
        return;
      }
      const fresh = settled
        .filter((t) => !seen.has(t.id))
        .sort((a, b) => (a.settled_at ?? '').localeCompare(b.settled_at ?? ''));
      setQueue((q) => [...q, ...fresh.filter((t) => !q.some((x) => x.id === t.id))]);
    } catch {
      /* results can wait for the next check */
    } finally {
      busy.current = false;
      setReady(true);
    }
  }, [uid]);

  useEffect(() => {
    void check();
  }, [check, location.pathname]);

  useEffect(() => {
    const onFocus = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    const id = window.setInterval(onFocus, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(id);
    };
  }, [check]);

  const markSeen = useCallback(
    (ids: string[]) => {
      if (!uid) return;
      const seen = readSeen(uid) ?? new Set<string>();
      ids.forEach((id) => seen.add(id));
      localStorage.setItem(seenKey(uid), JSON.stringify([...seen].slice(-1000)));
      setQueue((q) => q.filter((t) => !ids.includes(t.id)));
    },
    [uid],
  );

  const held = queue.reduce((sum, t) => sum + credited(t), 0);
  return { queue, held, ready, markSeen };
}

/** 1 = small win, 2 = good win, 3 = big win (parlays and long shots). */
export function winTier(t: Ticket): number {
  if (t.status !== 'won') return 0;
  const odds = Number(t.odds);
  if (t.type === 'parlay' || odds >= 5) return 3;
  if (odds >= 2.5) return 2;
  return 1;
}

type Phase = 'back' | 'charging' | 'front';

export function RevealOverlay({ queue, markSeen }: { queue: Ticket[]; markSeen: (ids: string[]) => void }) {
  const [phase, setPhase] = useState<Phase>('back');
  const [collecting, setCollecting] = useState(false);
  const [total] = useState(() => queue.length);
  const cardRef = useRef<HTMLDivElement>(null);
  const amountRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const t = queue[0];
  const index = total - queue.length + 1;
  const tier = t ? winTier(t) : 0;
  const amount = t ? credited(t) : 0;

  useEffect(() => {
    setPhase('back');
    setCollecting(false);
    btnRef.current?.focus();
  }, [t?.id]);

  if (!t) return null;

  function reveal() {
    if (phase !== 'back') return;
    const quick = reducedMotion();
    const wind = quick ? 0 : tier >= 2 ? 900 : 650;
    setPhase('charging');
    sfx.charge(wind / 1000 || 0.2);
    haptic(tier ? [8, 60, 8, 60, 12] : 8);
    window.setTimeout(() => {
      setPhase('front');
      sfx.flip();
      window.setTimeout(() => {
        if (t.status === 'won') {
          sfx.win(tier);
          haptic(tier >= 3 ? [30, 40, 30, 40, 80] : [20, 40, 40]);
          confetti(cardRef.current, tier);
          if (tier >= 3) {
            flash();
            shake(document.querySelector('.reveal-stage'), 10, 420);
          }
          pop(cardRef.current, tier);
        } else if (t.status === 'lost') {
          sfx.lose();
        } else {
          sfx.refund();
        }
        btnRef.current?.focus();
      }, quick ? 0 : 280);
    }, wind);
  }

  async function next() {
    if (collecting) return;
    if (amount > 0) {
      setCollecting(true);
      const coins = Math.max(4, Math.min(18, Math.round(Math.log2(amount + 1) * 2)));
      let released = false;
      await flyCoins(amountRef.current, balanceEl(), coins, (i) => {
        sfx.coin(i);
        if (!released) {
          released = true;
          markSeen([t.id]); // releases the held coins: the header counts up as coins land
        }
        pop(balanceEl(), 0.6);
      });
      if (!released) markSeen([t.id]);
    } else {
      markSeen([t.id]);
    }
  }

  function revealAll() {
    const wins = queue.filter((x) => x.status === 'won');
    const coins = queue.reduce((s, x) => s + credited(x), 0);
    if (wins.length) {
      confetti(null, Math.max(...wins.map(winTier)));
      sfx.win(Math.max(...wins.map(winTier)));
    }
    if (coins > 0) void flyCoins(cardRef.current, balanceEl(), 12, (i) => sfx.coin(i));
    markSeen(queue.map((x) => x.id));
  }

  const statusWord = t.status === 'won' ? 'You won' : t.status === 'lost' ? 'Lost' : 'Refunded';

  return (
    <div className="reveal-overlay" role="dialog" aria-modal="true" aria-label="Bet results">
      <div className="reveal-stage">
        <p className="reveal-head">
          Results are in
          {total > 1 && <span className="muted"> · {index} of {total}</span>}
        </p>

        <div ref={cardRef}
          className={`reveal-card phase-${phase} result-${t.status} tier-${tier}`}
          onClick={reveal}>
          <div className="reveal-inner">
            <div className="reveal-face reveal-back">
              <span className="reveal-logo">RamLive</span>
              <span className="reveal-q" aria-hidden="true">?</span>
              <span className="muted small">{t.type === 'parlay' ? `Parlay · ${t.parlay_legs.length} picks` : 'Single bet'}</span>
            </div>
            <div className="reveal-face reveal-front">
              <span className={`reveal-badge badge badge-${t.status}`}>{statusWord}</span>
              {t.type === 'parlay' ? (
                <ul className="leg-list reveal-legs">
                  {t.parlay_legs.map((leg, i) => (
                    <LegRow key={leg.id} leg={leg} style={{ animationDelay: `${120 + i * 90}ms` }} />
                  ))}
                </ul>
              ) : (
                <div className="reveal-pick">
                  <p className="slip-pick">{outcomeLabel(t.games, t.outcomes.kind)}</p>
                  {t.outcomes.props && <p className="slip-prop">{propLabel(t.outcomes.props)}</p>}
                  <p className="muted small">{t.games.home_team} vs {t.games.away_team} · {detail(t.games, t.outcomes.props)}</p>
                </div>
              )}
              <div className="reveal-amount" ref={amountRef}>
                {amount > 0 ? (
                  <>
                    <span className="reveal-plus">+</span>
                    <CountUp value={phase === 'front' ? amount : 0} duration={tier >= 3 ? 1400 : 900}
                      format={formatCoins} onStep={(p) => sfx.coin(Math.round(p * 12))} />
                  </>
                ) : (
                  <span className="reveal-zero">0</span>
                )}
                <span className="reveal-sub muted small">
                  {formatCoins(t.stake)} staked at {oddsX(t.odds)}
                </span>
              </div>
            </div>
          </div>
          {tier > 0 && <div className="reveal-beams" aria-hidden="true" />}
        </div>

        <div className="reveal-actions">
          {phase !== 'front' ? (
            <button ref={btnRef} className="btn btn-primary btn-block reveal-cta" onClick={reveal} disabled={phase === 'charging'}>
              {phase === 'charging' ? 'Revealing…' : 'Tap to reveal'}
            </button>
          ) : (
            <button ref={btnRef} className="btn btn-primary btn-block" onClick={() => void next()} disabled={collecting}>
              {amount > 0 ? `Collect ${formatCoins(amount)}` : queue.length > 1 ? 'Next' : 'Done'}
            </button>
          )}
          {queue.length > 1 && (
            <button className="btn btn-ghost btn-block" onClick={revealAll}>Skip · reveal all {queue.length}</button>
          )}
        </div>
      </div>
    </div>
  );
}
