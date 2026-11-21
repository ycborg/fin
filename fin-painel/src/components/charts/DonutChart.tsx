import { useEffect, useRef, useState } from 'react';
import { easeInOut, useTweenNumber } from '../../hooks/useTween';
import { formatBRL, formatPercent } from '../../lib/format';

export interface DonutSegment {
  id: string;
  label: string;
  value: number;
  color: string;
}

interface Props {
  segments: DonutSegment[];
  total: number;
  centerCaption: string;
  activeId: string | null;
  onActiveChange: (id: string | null) => void;
  /** Abrir a fatia (ex.: ver os lançamentos da categoria). Sem ela, as fatias só destacam. */
  onOpen?: (id: string) => void;
}

const SIZE = 240;
const R = 100;
const STROKE = 24;
const C = SIZE / 2;
const TOP = -Math.PI / 2;
/** Duração da redistribuição das fatias (abrir e trocar de período). */
const MORPH_MS = 750;

interface Arc { id: string; start: number; end: number }

function polar(angle: number, r = R) {
  return [C + r * Math.cos(angle), C + r * Math.sin(angle)] as const;
}

/** Arco SVG (traçado) de `start` a `end`, em radianos. Um arco de volta inteira fica a um fio de fechar. */
function arcPath(start: number, end: number): string {
  const e = Math.min(end, start + Math.PI * 2 - 0.0005);
  const [x1, y1] = polar(start);
  const [x2, y2] = polar(e);
  const large = e - start > Math.PI ? 1 : 0;
  return `M${x1.toFixed(2)},${y1.toFixed(2)} A${R},${R} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)}`;
}

function layout(segments: DonutSegment[], total: number): Arc[] {
  const gap = segments.length > 1 ? 0.02 : 0;
  let cursor = TOP;
  return segments.map((s) => {
    const sweep = total ? (s.value / total) * Math.PI * 2 : 0;
    const start = cursor + gap / 2;
    const end = cursor + sweep - gap / 2;
    cursor += sweep;
    return { id: s.id, start, end: Math.max(start + 0.001, end) };
  });
}

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Faz as fatias deslizarem do desenho anterior para o novo: as que continuam mudam
 * de tamanho e posição, as novas nascem do próprio ponto e as que saem encolhem até sumir.
 * Ao montar, o anel inteiro se abre a partir do topo.
 */
function useMorphingArcs(target: Arc[]): Arc[] {
  const [frame, setFrame] = useState<Arc[]>(() => target.map((a) => ({ ...a, start: TOP, end: TOP })));
  const shown = useRef<Arc[]>(frame);
  const sig = target.map((a) => `${a.id}:${a.start.toFixed(4)}:${a.end.toFixed(4)}`).join('|');

  useEffect(() => {
    const prev = new Map(shown.current.map((a) => [a.id, a]));
    const next = new Map(target.map((a) => [a.id, a]));
    const leaving = shown.current.filter((a) => !next.has(a.id));
    const from = [
      ...target.map((a) => prev.get(a.id) ?? { id: a.id, start: a.start, end: a.start }),
      ...leaving,
    ];
    const to = [
      ...target,
      ...leaving.map((a) => {
        const mid = (a.start + a.end) / 2;
        return { id: a.id, start: mid, end: mid };
      }),
    ];
    if (reduced()) {
      shown.current = target;
      setFrame(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / MORPH_MS);
      const e = easeInOut(p);
      const cur = p < 1
        ? to.map((b, i) => ({ id: b.id, start: from[i].start + (b.start - from[i].start) * e, end: from[i].end + (b.end - from[i].end) * e }))
        : target;
      shown.current = cur;
      setFrame(cur);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // `sig` representa o conteúdo de `target`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  return frame;
}

/**
 * Donut de espessura fina. O centro mostra o total do período e, ao tocar
 * (ou passar o cursor, ou focar) uma fatia, alterna para nome, valor e percentual.
 */
export function DonutChart({ segments, total, centerCaption, activeId, onActiveChange, onOpen }: Props) {
  // Como a fatia ativa foi escolhida: muda a dica do centro ("clique" no mouse, "toque de novo" no celular)
  const [via, setVia] = useState<'mouse' | 'touch' | null>(null);
  const arcs = useMorphingArcs(layout(segments, total));
  const totalShown = useTweenNumber(total, MORPH_MS);

  // Guarda cor e nome de quem já passou pelo gráfico, para as fatias que estão saindo
  const meta = useRef(new Map<string, DonutSegment>());
  for (const s of segments) meta.current.set(s.id, s);
  const live = new Set(segments.map((s) => s.id));

  const active = segments.find((s) => s.id === activeId);

  // Mouse: passar destaca, clicar abre. Toque: o primeiro destaca (como o hover), o segundo na mesma fatia abre.
  const pointerUp = (e: React.PointerEvent, id: string) => {
    if (e.pointerType === 'mouse') {
      if (e.button === 0 && onOpen) onOpen(id);
      return;
    }
    if (onOpen && activeId === id && via === 'touch') onOpen(id);
    else {
      setVia('touch');
      onActiveChange(id);
    }
  };
  // Toque fora das fatias (no miolo ou no fundo do anel) desfaz o destaque
  const tapOutside = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' && !(e.target as Element).closest('.donut__arc')) onActiveChange(null);
  };
  const hint = !onOpen || !active ? null : via === 'touch' ? 'Toque de novo para ver os lançamentos' : via === 'mouse' ? 'Clique para ver os lançamentos' : null;
  const activePct = active && total ? active.value / total : 0;

  return (
    <div className="donut" onPointerUp={tapOutside}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="donut__svg" role="img" aria-label={`${centerCaption}: ${formatBRL(total)}`}>
        <circle cx={C} cy={C} r={R} fill="none" stroke="#1C201D" strokeWidth={STROKE} />
        {arcs.map((a) => {
          const s = meta.current.get(a.id);
          if (!s || a.end - a.start < 0.0005) return null;
          const on = live.has(a.id);
          const pct = total ? s.value / total : 0;
          return (
            <path
              key={a.id}
              d={arcPath(a.start, a.end)}
              fill="none"
              stroke={s.color}
              strokeWidth={activeId === a.id ? STROKE + 4 : STROKE}
              opacity={activeId && activeId !== a.id ? 0.35 : 1}
              className="donut__arc"
              style={on ? undefined : { pointerEvents: 'none' }}
              tabIndex={on ? 0 : -1}
              role="button"
              aria-hidden={!on}
              aria-label={`${s.label}: ${formatBRL(s.value)}, ${formatPercent(pct)}`}
              onPointerEnter={(e) => {
                if (e.pointerType !== 'mouse') return;
                setVia('mouse');
                onActiveChange(a.id);
              }}
              onPointerLeave={(e) => e.pointerType === 'mouse' && onActiveChange(null)}
              onPointerUp={(e) => on && pointerUp(e, a.id)}
              onKeyDown={(e) => {
                if (onOpen && on && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onOpen(a.id);
                }
              }}
              onFocus={(e) => {
                // No celular o toque também dá foco na fatia, logo depois do pointerup: esse foco não pode apagar
                // o "veio de toque", senão o segundo toque não abre. Só o foco de teclado (Tab) zera a dica.
                if (e.currentTarget.matches(':focus-visible')) setVia(null);
                onActiveChange(a.id);
              }}
              onBlur={() => onActiveChange(null)}
            />
          );
        })}
      </svg>
      {/* `key` reinicia a animação de fade a cada troca de conteúdo do centro */}
      <div className="donut__center" aria-live="polite" key={active?.id ?? 'total'}>
        {active ? (
          <>
            <span className="donut__caption">
              <span className="dot" style={{ background: active.color }} />
              {active.label}
            </span>
            <strong className="donut__value">{formatBRL(active.value)}</strong>
            <span className="donut__pct">{formatPercent(activePct)} do total</span>
            {hint && <span className="donut__hint">{hint} ›</span>}
          </>
        ) : (
          <>
            <span className="donut__caption">{centerCaption}</span>
            <strong className="donut__value">{formatBRL(totalShown)}</strong>
            <span className="donut__pct">{segments.length} {segments.length === 1 ? 'categoria' : 'categorias'}</span>
          </>
        )}
      </div>
    </div>
  );
}
