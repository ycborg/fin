import { useEffect, useRef, useState } from 'react';

/** Curva suave nas duas pontas (começa e termina devagar). */
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Interpola uma lista de números até o alvo ao longo de `duration` ms.
 * Se a quantidade de números mudar, salta direto para o alvo.
 * Respeita "reduzir movimento" do sistema.
 */
export function useTween(target: readonly number[], duration = 450): number[] {
  const [value, setValue] = useState<number[]>(() => [...target]);
  const current = useRef<number[]>([...target]);
  const key = target.join('|');

  useEffect(() => {
    const from = current.current;
    const to = [...target];
    if (from.length !== to.length || reduced() || duration <= 0) {
      current.current = to;
      setValue(to);
      return;
    }
    if (from.every((v, i) => v === to[i])) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const e = easeInOut(p);
      const next = to.map((v, i) => from[i] + (v - from[i]) * e);
      current.current = next;
      setValue(next);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // `key` representa o conteúdo de `target`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, duration]);

  return value;
}

/** Atalho para um único número (ex.: valores que "rolam" até o novo total). */
export function useTweenNumber(target: number, duration = 450): number {
  return useTween([target], duration)[0];
}
