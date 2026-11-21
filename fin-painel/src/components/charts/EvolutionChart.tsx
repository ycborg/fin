import { useId, useState } from 'react';
import { useElementWidth } from '../../hooks/useElementWidth';
import { useTween } from '../../hooks/useTween';
import type { MonthPoint } from '../../lib/finance';
import { formatBRL, formatNumberCompact, formatSigned, monthLabel, monthName } from '../../lib/format';

const COLORS = { income: '#B5C98E', expense: '#A19E96', accent: '#CDB27A', grid: 'rgba(236,232,223,.07)', base: 'rgba(236,232,223,.14)', faint: '#6B6963', paper: '#ECE8DF' };

/** Passo "redondo" para os limites do eixo: 250, 500, 1.000, 2.500… */
function niceStep(range: number): number {
  const mag = 10 ** Math.floor(Math.log10(Math.max(range, 1)));
  const norm = range / mag;
  return (norm <= 1 ? 0.25 : norm <= 2.5 ? 0.5 : norm <= 5 ? 1 : 2.5) * mag;
}

/**
 * Evolução mensal no estilo caderneta: entradas e saídas como duas linhas finas;
 * o vão entre elas é o saldo, sombreado em sálvia quando sobra e em argila quando falta.
 * O saldo de cada mês vem escrito embaixo. Toque, arraste, mouse ou setas trocam o mês,
 * e a leitura fixa acima do gráfico mostra os valores (sem tooltip flutuante).
 * Com `partialLast`, o último mês (ainda em andamento) é ligado por um trecho tracejado.
 */
export function EvolutionChart({ data, height = 240, partialLast = false }: { data: MonthPoint[]; height?: number; partialLast?: boolean }) {
  const [ref, measured] = useElementWidth<HTMLDivElement>();
  const uid = useId().replace(/:/g, '');
  const [picked, setPicked] = useState<number | null>(null);
  const sel = picked != null && picked < data.length ? picked : data.length - 1;
  const d = data[sel];

  const width = Math.max(measured, 280);
  const compact = width < 520;
  const P = { t: 14, r: compact ? 12 : 20, b: 50, l: compact ? 12 : 20 };
  const iw = width - P.l - P.r;
  const ih = height - P.t - P.b;
  const values = data.flatMap((m) => [m.income, m.expense]);
  const hi = Math.max(...values, 1);
  const lo = Math.min(...values);
  // Escala na faixa dos dados (não a partir de zero), para as linhas ocuparem o gráfico.
  const step = niceStep(hi - lo || hi);
  const max = Math.ceil(hi / step) * step;
  const min = Math.max(0, Math.floor((lo * 0.85) / step) * step);
  const y = (v: number) => P.t + ((max - v) / (max - min || 1)) * ih;
  const dx = data.length > 1 ? iw / (data.length - 1) : 0;
  const x = (i: number) => P.l + dx * i;
  const pts = (k: 'income' | 'expense', from = 0, to = data.length) =>
    data.slice(from, to).map((m, i) => `${x(i + from).toFixed(1)},${y(m[k]).toFixed(1)}`).join(' ');
  // Mês em andamento: as linhas até o penúltimo mês são cheias e o último trecho é tracejado.
  const solidEnd = partialLast && data.length > 1 ? data.length - 1 : data.length;
  const top = P.t;
  const bot = P.t + ih;
  const x0 = x(0);
  const x1 = x(data.length - 1);
  const every = compact && data.length > 6 ? 2 : 1;

  // Fio de latão, pontos e números deslizam até o mês escolhido em vez de saltar
  const [selX, expY, incY, income, expense, net] = useTween([x(sel), y(d.expense), y(d.income), d.income, d.expense, d.net], 520);

  const pick = (clientX: number, el: SVGSVGElement) => {
    const r = el.getBoundingClientRect();
    const i = Math.round(((clientX - r.left) * (width / r.width) - P.l) / (dx || 1));
    setPicked(Math.max(0, Math.min(data.length - 1, i)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowRight') setPicked(Math.min(data.length - 1, sel + 1));
    else if (e.key === 'ArrowLeft') setPicked(Math.max(0, sel - 1));
    else return;
    e.preventDefault();
  };

  return (
    <div className="evo">
      <div className="readout" aria-live="polite">
        <span className="readout__month serif">{monthName(d.key)}{partialLast && sel === data.length - 1 && <small className="readout__partial">até hoje</small>}</span>
        <span><small>Entrou</small><b className="is-positive">{formatBRL(income)}</b></span>
        <span><small>Saiu</small><b>{formatBRL(expense)}</b></span>
        <span><small>Saldo</small><b className={d.net >= 0 ? 'is-positive' : 'is-negative'}>{formatSigned(net)}</b></span>
      </div>
      <ul className="evo__legend" aria-hidden="true">
        <li><i className="evo__line" style={{ background: COLORS.income }} />Entradas</li>
        <li><i className="evo__line" style={{ background: COLORS.expense }} />Saídas</li>
        <li><i className="evo__swatch" style={{ background: 'rgba(181,201,142,.4)' }} />sobrou</li>
        <li><i className="evo__swatch" style={{ background: 'rgba(217,139,112,.45)' }} />faltou</li>
      </ul>
      <div
        ref={ref}
        className="evo__canvas"
        tabIndex={0}
        role="group"
        aria-label="Evolução mensal de entradas e saídas. Use as setas para trocar o mês."
        onKeyDown={onKey}
      >
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
          onPointerMove={(e) => (e.buttons || e.pointerType === 'mouse') && pick(e.clientX, e.currentTarget)}
          aria-hidden="true"
        >
          {/* Grade de caderno: linhas pontilhadas finas, rótulos discretos à esquerda */}
          {[max, (max + min) / 2, min].map((t, i) => (
            <g key={i}>
              {i < 2 && <line x1={P.l} x2={width - P.r} y1={y(t)} y2={y(t)} stroke={COLORS.grid} strokeDasharray="2 4" />}
              <text x={P.l} y={y(t) - 5} className="chart-label">R$ {(t / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil</text>
            </g>
          ))}
          <line x1={P.l} x2={width - P.r} y1={bot} y2={bot} stroke={COLORS.base} />

          {/* `key`: ao trocar 6/12 meses, as linhas se desenham de novo */}
          <g key={data.length}>
          {/* Vão entre as linhas, recortado pelo lado em que cada uma está */}
          <defs>
            <clipPath id={`${uid}-above-expense`}><polygon points={`${pts('expense')} ${x1},${top - 20} ${x0},${top - 20}`} /></clipPath>
            <clipPath id={`${uid}-above-income`}><polygon points={`${pts('income')} ${x1},${top - 20} ${x0},${top - 20}`} /></clipPath>
          </defs>
          <polygon className="evo__fade" points={`${pts('income')} ${x1},${bot} ${x0},${bot}`} fill="var(--positive-wash)" clipPath={`url(#${uid}-above-expense)`} />
          <polygon className="evo__fade" points={`${pts('expense')} ${x1},${bot} ${x0},${bot}`} fill="var(--negative-wash)" clipPath={`url(#${uid}-above-income)`} />

          {/* Mês selecionado: fio de latão */}
          <line x1={selX} x2={selX} y1={top - 4} y2={bot} stroke={COLORS.accent} strokeWidth={1} />

          <polyline className="evo__draw" pathLength={1} points={pts('expense', 0, solidEnd)} fill="none" stroke={COLORS.expense} strokeWidth={1.5} strokeLinejoin="round" />
          <polyline className="evo__draw" pathLength={1} points={pts('income', 0, solidEnd)} fill="none" stroke={COLORS.income} strokeWidth={2} strokeLinejoin="round" />
          {solidEnd < data.length && (
            <g className="evo__fade evo__fade--late">
              <polyline points={pts('expense', solidEnd - 1)} fill="none" stroke={COLORS.expense} strokeWidth={1.5} strokeDasharray="3 4" />
              <polyline points={pts('income', solidEnd - 1)} fill="none" stroke={COLORS.income} strokeWidth={2} strokeDasharray="3 4" />
            </g>
          )}
          </g>
          <circle cx={selX} cy={expY} r={4} fill="var(--bg-base)" stroke={COLORS.expense} strokeWidth={1.5} />
          <circle cx={selX} cy={incY} r={4.5} fill={COLORS.income} />

          {/* Rodapé: mês e saldo de cada mês, em serifa */}
          {data.map((m, i) => {
            if ((data.length - 1 - i) % every) return null;
            const on = i === sel;
            const anchor = i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle';
            return (
              <g key={m.key}>
                <text x={x(i)} y={bot + 18} textAnchor={anchor} className="chart-label" fill={on ? COLORS.paper : COLORS.faint}>
                  {monthLabel(m.key).slice(0, 3)}
                </text>
                <text
                  x={x(i)}
                  y={bot + 38}
                  textAnchor={anchor}
                  className="evo__net"
                  fill={m.net >= 0 ? COLORS.income : '#D98B70'}
                  opacity={on ? 1 : 0.6}
                  fontSize={compact ? 14 : 16}
                >
                  {/* No celular, "+3,2k" no lugar de "+3.226" para os saldos caberem lado a lado */}
                  {(m.net >= 0 ? '+' : '−') + (compact ? formatNumberCompact(Math.abs(m.net)) : Math.round(Math.abs(m.net)).toLocaleString('pt-BR'))}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
