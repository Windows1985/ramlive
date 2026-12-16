import type { Game, OutcomeKind, Prop } from './types';

const dateFmt = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

/** Formats a UTC timestamp in the viewer's own timezone. */
export function formatTime(iso: string): string {
  return dateFmt.format(new Date(iso));
}

export function formatCoins(n: number): string {
  return n.toLocaleString();
}

/** Plain odds for form inputs: 1.50 */
export function formatOdds(n: number): string {
  return Number(n).toFixed(2);
}

/** Odds for display: 6.50 → "6.5x", 2.00 → "2x", 1.67 → "1.67x". */
export function oddsX(n: number): string {
  return Number(n).toFixed(2).replace(/\.?0+$/, '') + 'x';
}

/** floor(stake × odds) using integer maths, matching the database exactly. */
export function payout(stake: number, odds: number): number {
  const cents = Math.round(Number(odds) * 100);
  return Math.floor((stake * cents) / 100);
}

const cents = (odds: number) => BigInt(Math.round(Number(odds) * 100));

/** Exact combined parlay odds as a number (for display). */
export function parlayOdds(odds: number[]): number {
  return odds.reduce((acc, o) => acc * Number(o), 1);
}

/** floor(stake × product of odds), exact with BigInt, matching the database. */
export function parlayPayout(stake: number, odds: number[]): number {
  const num = odds.reduce((acc, o) => acc * cents(o), BigInt(stake));
  return Number(num / 100n ** BigInt(odds.length));
}

/** True when the combined odds go over the 1000x cap. */
export function parlayTooBig(odds: number[]): boolean {
  return odds.reduce((acc, o) => acc * cents(o), 1n) > 1000n * 100n ** BigInt(odds.length);
}

export const MAX_PARLAY_PICKS = 8;

export function outcomeLabel(game: Pick<Game, 'home_team' | 'away_team'>, kind: OutcomeKind): string {
  if (kind === 'home') return game.home_team;
  if (kind === 'away') return game.away_team;
  if (kind === 'yes') return 'Yes';
  if (kind === 'no') return 'No';
  return 'Draw';
}

/** "J. Smith: 10+ rebounds" */
export function propLabel(p: Pick<Prop, 'player' | 'stat' | 'threshold'>): string {
  return `${p.player}: ${p.threshold}+ ${p.stat}`;
}

/** What the user is backing, e.g. "Rams" or "Yes · J. Smith: 10+ rebounds". */
export function pickLabel(
  game: Pick<Game, 'home_team' | 'away_team'>,
  kind: OutcomeKind,
  prop?: Pick<Prop, 'player' | 'stat' | 'threshold'> | null,
): string {
  return prop ? `${outcomeLabel(game, kind)} · ${propLabel(prop)}` : outcomeLabel(game, kind);
}

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Local datetime-local value → UTC ISO string. */
export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}

export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message: unknown }).message);
    if (msg === 'Failed to fetch' || msg.includes('NetworkError')) return 'Network error. Check your connection and try again.';
    return msg;
  }
  return 'Something went wrong. Please try again.';
}

export function sortOutcomes<T extends { kind: OutcomeKind }>(outcomes: T[]): T[] {
  const order: Record<OutcomeKind, number> = { home: 0, draw: 1, away: 2, yes: 0, no: 1 };
  return [...outcomes].sort((a, b) => order[a.kind] - order[b.kind]);
}

/** Implied win chance in whole percent: 2.00 → 50. */
export function chanceFromOdds(odds: number): number {
  return Math.round(100 / Number(odds));
}

/** Fair decimal odds for a win chance in percent: 60 → 1.67. */
export function oddsFromChance(pct: number): number {
  return Math.round(10000 / pct) / 100;
}
