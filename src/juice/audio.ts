// Tiny synthesized sound effects (Web Audio, no files). Every sound follows a user tap,
// so browsers allow playback. Muting is remembered on this device.

const MUTE_KEY = 'ramlive:muted';
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = localStorage.getItem(MUTE_KEY) === '1';
const listeners = new Set<(m: boolean) => void>();

export function isMuted(): boolean {
  return muted;
}

export function setMuted(m: boolean): void {
  muted = m;
  localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  listeners.forEach((l) => l(m));
}

export function onMuteChange(l: (m: boolean) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function audio(): { ac: AudioContext; out: GainNode } | null {
  if (muted) return null;
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.22;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return { ac: ctx, out: master! };
  } catch {
    return null;
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', vol = 1, slideTo?: number) {
  const a = audio();
  if (!a) return;
  const t = a.ac.currentTime + start;
  const osc = a.ac.createOscillator();
  const g = a.ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(a.out);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise(start: number, dur: number, from: number, to: number, vol = 0.6) {
  const a = audio();
  if (!a) return;
  const t = a.ac.currentTime + start;
  const buf = a.ac.createBuffer(1, Math.ceil(a.ac.sampleRate * dur), a.ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = a.ac.createBufferSource();
  src.buffer = buf;
  const f = a.ac.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 1.2;
  f.frequency.setValueAtTime(from, t);
  f.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = a.ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(a.out);
  src.start(t);
}

const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98];

export const sfx = {
  /** Selecting an outcome. */
  tap: () => tone(880, 0, 0.06, 'triangle', 0.5),
  /** Adding a parlay pick: pitch climbs with each leg (combo meter). */
  combo: (n: number) => {
    const f = NOTES[Math.min(Math.max(n - 1, 0), NOTES.length - 1)];
    tone(f, 0, 0.09, 'triangle', 0.7);
    tone(f * 1.5, 0.05, 0.12, 'sine', 0.35);
  },
  remove: () => tone(520, 0, 0.09, 'triangle', 0.4, 300),
  /** Toggle / tab / small UI. */
  tick: () => tone(1400, 0, 0.025, 'square', 0.12),
  /** One coin landing; i raises pitch so a stream of coins rises. */
  coin: (i = 0) => {
    const f = 1800 + Math.min(i, 20) * 45;
    tone(f, 0, 0.05, 'square', 0.12);
    tone(f * 1.33, 0.035, 0.08, 'sine', 0.25);
  },
  /** Bet placed. */
  placed: () => {
    noise(0, 0.18, 600, 3500, 0.35);
    tone(659.25, 0.06, 0.1, 'triangle', 0.6);
    tone(987.77, 0.14, 0.22, 'triangle', 0.6);
  },
  /** Reveal wind-up. */
  charge: (dur: number) => {
    noise(0, dur, 200, 2400, 0.4);
    tone(110, 0, dur, 'sawtooth', 0.08, 440);
  },
  flip: () => noise(0, 0.12, 2500, 900, 0.5),
  /** Win fanfare; bigger tiers play a longer arpeggio. */
  win: (tier: number) => {
    const seq = tier >= 3 ? [0, 2, 4, 5, 7, 8] : tier === 2 ? [0, 2, 3, 5] : [0, 2, 3];
    seq.forEach((n, i) => {
      tone(NOTES[n], i * 0.085, 0.28, 'triangle', 0.6);
      tone(NOTES[n] * 2, i * 0.085, 0.18, 'sine', 0.18);
    });
    if (tier >= 3) noise(0, 0.6, 3000, 8000, 0.25);
  },
  lose: () => {
    tone(330, 0, 0.18, 'sine', 0.4, 247);
    tone(247, 0.16, 0.3, 'sine', 0.35, 196);
  },
  refund: () => tone(660, 0, 0.14, 'sine', 0.4),
  error: () => {
    tone(140, 0, 0.12, 'square', 0.25);
    tone(110, 0.1, 0.16, 'square', 0.25);
  },
};
