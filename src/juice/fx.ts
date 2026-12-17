// Visual "juice": squash/pop, shake, flying chips and coins, confetti.
// Everything degrades to nothing (or a simple fade) when the user prefers reduced motion.

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function haptic(pattern: number | number[] = 10): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* not supported */
  }
}

type Target = Element | null | undefined;

const center = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/** Squash-and-stretch pop on an element. */
export function pop(el: Target, strength = 1): void {
  if (!el || reducedMotion()) return;
  const s = 0.08 * strength;
  el.animate(
    [
      { transform: 'scale(1)' },
      { transform: `scale(${1 - s}, ${1 - s * 0.6})`, offset: 0.25 },
      { transform: `scale(${1 + s * 0.8}, ${1 + s})`, offset: 0.6 },
      { transform: 'scale(1)' },
    ],
    { duration: 320, easing: 'cubic-bezier(.2,.8,.3,1.2)' },
  );
}

/** Horizontal shake: errors and "charging" reveals. */
export function shake(el: Target, px = 8, duration = 360): void {
  if (!el || reducedMotion()) return;
  el.animate(
    [0, -1, 1, -0.8, 0.8, -0.5, 0.5, -0.2, 0].map((k) => ({ transform: `translateX(${k * px}px)` })),
    { duration, easing: 'ease-out' },
  );
}

function layer(): HTMLDivElement {
  let l = document.getElementById('fx-layer') as HTMLDivElement | null;
  if (!l) {
    l = document.createElement('div');
    l.id = 'fx-layer';
    l.setAttribute('aria-hidden', 'true');
    document.body.appendChild(l);
  }
  return l;
}

/** A chip with text that arcs from one element to another (adding a parlay pick). */
export function flyChip(from: Target, to: Target, text: string): Promise<void> {
  if (!from || !to || reducedMotion()) return Promise.resolve();
  const a = center(from);
  const b = center(to);
  const chip = document.createElement('div');
  chip.className = 'fx-chip';
  chip.textContent = text;
  layer().appendChild(chip);
  const lift = Math.min(160, Math.abs(b.y - a.y) * 0.35 + 60);
  const anim = chip.animate(
    [
      { transform: `translate(${a.x}px, ${a.y}px) translate(-50%, -50%) scale(0.6)`, opacity: 0 },
      { transform: `translate(${a.x}px, ${a.y - 24}px) translate(-50%, -50%) scale(1.15)`, opacity: 1, offset: 0.18 },
      { transform: `translate(${(a.x + b.x) / 2}px, ${Math.min(a.y, b.y) - lift}px) translate(-50%, -50%) scale(1)`, offset: 0.55 },
      { transform: `translate(${b.x}px, ${b.y}px) translate(-50%, -50%) scale(0.5)`, opacity: 0.2 },
    ],
    { duration: 560, easing: 'cubic-bezier(.45,0,.55,1)' },
  );
  return anim.finished.then(() => chip.remove(), () => chip.remove());
}

/**
 * Coins that burst out of one element and stream into another, one after another.
 * onLand(i) runs as each coin arrives (play a tick, bump the counter).
 */
export function flyCoins(from: Target, to: Target, count: number, onLand?: (i: number) => void): Promise<void> {
  if (!from || !to) return Promise.resolve();
  const n = Math.max(1, Math.min(count, 18));
  if (reducedMotion()) {
    onLand?.(0);
    return Promise.resolve();
  }
  const a = center(from);
  const b = center(to);
  const runs: Promise<void>[] = [];
  for (let i = 0; i < n; i++) {
    const coin = document.createElement('div');
    coin.className = 'fx-coin';
    layer().appendChild(coin);
    const ang = Math.random() * Math.PI * 2;
    const r = 30 + Math.random() * 50;
    const sx = a.x + Math.cos(ang) * r;
    const sy = a.y + Math.sin(ang) * r - 20;
    const delay = i * 55;
    const anim = coin.animate(
      [
        { transform: `translate(${a.x}px, ${a.y}px) translate(-50%,-50%) scale(0.3)`, opacity: 0 },
        { transform: `translate(${sx}px, ${sy}px) translate(-50%,-50%) scale(1.1)`, opacity: 1, offset: 0.3 },
        { transform: `translate(${(sx + b.x) / 2}px, ${Math.min(sy, b.y) - 40}px) translate(-50%,-50%) scale(0.9)`, offset: 0.65 },
        { transform: `translate(${b.x}px, ${b.y}px) translate(-50%,-50%) scale(0.45)`, opacity: 0.9 },
      ],
      { duration: 700 + Math.random() * 120, delay, easing: 'cubic-bezier(.3,0,.6,1)', fill: 'backwards' },
    );
    runs.push(
      anim.finished.then(
        () => {
          coin.remove();
          onLand?.(i);
        },
        () => coin.remove(),
      ),
    );
  }
  return Promise.all(runs).then(() => undefined);
}

const TIER_COLORS: Record<number, string[]> = {
  1: ['#4f8cff', '#8db4ff', '#ffffff', '#2f6fe8'],
  2: ['#4f8cff', '#a78bfa', '#ffffff', '#8db4ff', '#c4b5fd'],
  3: ['#ffd166', '#ffb703', '#ffffff', '#4f8cff', '#ffe8a3', '#fb8500'],
};

interface Bit {
  x: number; y: number; vx: number; vy: number; rot: number; vr: number;
  w: number; h: number; color: string; life: number; shape: 0 | 1;
}

/** Canvas confetti burst from a point. tier 1-3 scales the amount and colours. */
export function confetti(origin: Target, tier = 1): void {
  if (reducedMotion()) return;
  const o = origin ? center(origin) : { x: innerWidth / 2, y: innerHeight / 2 };
  const canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  layer().appendChild(canvas);
  const c = canvas.getContext('2d');
  if (!c) return canvas.remove();
  c.scale(dpr, dpr);

  const colors = TIER_COLORS[tier] ?? TIER_COLORS[1];
  const count = [0, 70, 120, 220][tier] ?? 70;
  const bits: Bit[] = [];
  const spawn = (n: number, x: number, y: number, spread: number, power: number) => {
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * spread;
      const sp = power * (0.45 + Math.random() * 0.75);
      bits.push({
        x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
        w: 5 + Math.random() * 6, h: 8 + Math.random() * 8,
        color: colors[(Math.random() * colors.length) | 0], life: 1, shape: Math.random() < 0.3 ? 1 : 0,
      });
    }
  };
  spawn(count, o.x, o.y, Math.PI * 1.6, 13);
  if (tier >= 3) {
    // Side cannons for the big ones.
    setTimeout(() => {
      spawn(60, 0, innerHeight * 0.75, 0.9, 19);
      bits.slice(-60).forEach((b) => (b.vx = Math.abs(b.vx) + 6));
      spawn(60, innerWidth, innerHeight * 0.75, 0.9, 19);
      bits.slice(-60).forEach((b) => (b.vx = -Math.abs(b.vx) - 6));
    }, 180);
  }

  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min((now - last) / 16.67, 3);
    last = now;
    c.clearRect(0, 0, innerWidth, innerHeight);
    let alive = 0;
    for (const b of bits) {
      if (b.life <= 0) continue;
      b.vy += 0.32 * dt;
      b.vx *= 0.985;
      b.vy *= 0.985;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.rot += b.vr * dt;
      if (b.y > innerHeight + 40) b.life = 0;
      else if (b.vy > 0) b.life -= 0.006 * dt;
      if (b.life <= 0) continue;
      alive++;
      c.save();
      c.globalAlpha = Math.max(0, Math.min(1, b.life * 1.5));
      c.translate(b.x, b.y);
      c.rotate(b.rot);
      c.fillStyle = b.color;
      if (b.shape) {
        c.beginPath();
        c.arc(0, 0, b.w / 2, 0, Math.PI * 2);
        c.fill();
      } else {
        c.scale(1, Math.cos(b.rot * 3)); // ribbon flutter
        c.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      }
      c.restore();
    }
    if (alive > 0) requestAnimationFrame(step);
    else canvas.remove();
  };
  requestAnimationFrame(step);
}

/** Full-screen flash for the biggest moments. */
export function flash(color = 'rgba(255, 209, 102, 0.35)'): void {
  if (reducedMotion()) return;
  const f = document.createElement('div');
  f.className = 'fx-flash';
  f.style.background = color;
  layer().appendChild(f);
  f.animate([{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 0 }], { duration: 650, easing: 'ease-out' })
    .finished.then(() => f.remove(), () => f.remove());
}

/** The header balance pill (target for coins). */
export const balanceEl = (): Element | null => document.querySelector('.balance');
