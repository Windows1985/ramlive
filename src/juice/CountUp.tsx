import { useEffect, useRef, useState } from 'react';
import { reducedMotion } from './fx';

interface Props {
  value: number;
  format?: (n: number) => string;
  /** ms for the roll; scales down for tiny changes. */
  duration?: number;
  /** Decimal places to animate through (odds use 2). */
  decimals?: number;
  className?: string;
  /** Called on roughly every visible step while rolling (for tick sounds). */
  onStep?: (progress: number) => void;
  /** Roll up from this number on first render instead of starting at value. */
  start?: number;
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** A number that rolls to its new value and flashes up / down. */
export default function CountUp({ value, format = (n) => n.toLocaleString(), duration = 700, decimals = 0, className = '', onStep, start }: Props) {
  const [shown, setShown] = useState(start ?? value);
  const [dir, setDir] = useState<'' | 'up' | 'down'>('');
  const from = useRef(start ?? value);
  const quiet = useRef(start !== undefined);
  const frame = useRef(0);
  const stepRef = useRef(onStep);
  stepRef.current = onStep;

  useEffect(() => {
    const start = from.current;
    if (start === value) return;
    if (!quiet.current) setDir(value > start ? 'up' : 'down');
    quiet.current = false;
    const clear = window.setTimeout(() => setDir(''), duration + 500);
    if (reducedMotion()) {
      from.current = value;
      setShown(value);
      return () => window.clearTimeout(clear);
    }
    const f = 10 ** decimals;
    const t0 = performance.now();
    const len = Math.min(duration, 250 + Math.abs(value - start) * f * 4);
    let lastStep = -1;
    cancelAnimationFrame(frame.current);
    const run = (now: number) => {
      const p = Math.min(1, (now - t0) / len);
      const v = Math.round((start + (value - start) * easeOut(p)) * f) / f;
      from.current = v;
      setShown(v);
      const bucket = Math.floor(p * 12);
      if (bucket !== lastStep && p < 1) {
        lastStep = bucket;
        stepRef.current?.(p);
      }
      if (p < 1) frame.current = requestAnimationFrame(run);
    };
    frame.current = requestAnimationFrame(run);
    return () => {
      cancelAnimationFrame(frame.current);
      window.clearTimeout(clear);
    };
  }, [value, duration, decimals]);

  return <span className={`countup ${dir ? `countup-${dir}` : ''} ${className}`}>{format(shown)}</span>;
}
