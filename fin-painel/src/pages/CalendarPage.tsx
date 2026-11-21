import { useMemo, useRef, useState } from 'react';
import { IconChevronLeft, IconChevronRight, IconPlus } from '../components/Icons';
import { LedgerRow } from '../components/LedgerRow';
import { PageHeader } from '../components/PageHeader';
import { useData } from '../context/DataContext';
import { useTweenNumber } from '../hooks/useTween';
import { useTransactionActions } from '../hooks/useTransactionActions';
import { groupByDay, summarize } from '../lib/finance';
import {
  addMonths, dayKeyOf, formatBRL, formatDayHeading, formatNumberCompact, formatSigned,
  monthKey, monthKeyOf, monthLabel, WEEKDAYS_SHORT,
} from '../lib/format';

/** 0 = domingo (padrão brasileiro), 1 = segunda-feira. */
const WEEK_START: 0 | 1 = 0;

interface GridCell {
  day: string;
  /** Dia pertencente ao mês anterior ou seguinte (exibido apagado). */
  outside: boolean;
}

/**
 * Monta a grade mensal em semanas completas. Os espaços antes do dia 1 e depois
 * do último dia são preenchidos com os dias dos meses vizinhos.
 */
function buildGrid(key: string, weekStart: 0 | 1): GridCell[] {
  const [y, m] = key.split('-').map(Number);
  const lead = (new Date(y, m - 1, 1).getDay() - weekStart + 7) % 7;
  const days = new Date(y, m, 0).getDate();
  const total = Math.ceil((lead + days) / 7) * 7;
  // new Date() normaliza dias fora do intervalo (0 → último dia do mês anterior, 32 → próximo mês).
  return Array.from({ length: total }, (_, i) => {
    const d = new Date(y, m - 1, i - lead + 1);
    return { day: dayKeyOf(d), outside: monthKeyOf(d) !== key };
  });
}

/**
 * Calendário no estilo caderneta: a folha do mês é pautada (uma linha por semana), cada dia
 * mostra quanto saiu e um traço de tinta proporcional ao gasto; entrada vira um ponto sálvia.
 * O dia escolhido abre ao lado (desktop) ou logo abaixo (celular), como no livro-caixa.
 */
export function CalendarPage() {
  const weekStart = WEEK_START;
  const { transactions } = useData();
  const actions = useTransactionActions();
  const todayKey = dayKeyOf(new Date());
  const [month, setMonth] = useState(monthKeyOf(new Date()));
  const [selected, setSelected] = useState<string | null>(todayKey);
  // Direção da última troca de mês (1 = avançou, -1 = voltou, 0 = ainda não trocou): define de que lado a página entra
  const [dir, setDir] = useState<-1 | 0 | 1>(0);
  const panelRef = useRef<HTMLElement>(null);

  const goTo = (next: string) => {
    if (next === month) return;
    setDir(next > month ? 1 : -1);
    setMonth(next);
    // No mês atual, volta para hoje; nos outros, nenhum dia aberto até tocar em um
    setSelected(next === monthKeyOf(new Date()) ? todayKey : null);
  };

  const pick = (day: string) => {
    if (day.slice(0, 7) !== month) goTo(day.slice(0, 7));
    setSelected(day);
    // No celular o dia abre abaixo da folha: rola até ele se estiver fora da tela
    if (window.matchMedia('(max-width: 1023px)').matches) {
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    }
  };

  const grid = buildGrid(month, weekStart);
  const monthTx = useMemo(() => transactions.filter((t) => monthKey(t.date) === month), [transactions, month]);
  const byDay = useMemo(() => groupByDay(monthTx), [monthTx]);
  const totals = summarize(monthTx);
  const income = useTweenNumber(totals.income, 520);
  const expense = useTweenNumber(totals.expense, 520);
  const net = useTweenNumber(totals.net, 520);
  const slide = dir === 0 ? '' : dir > 0 ? ' cal-slide--next' : ' cal-slide--prev';
  // O traço de tinta é relativo ao dia de maior gasto do mês
  const maxExpense = Math.max(1, ...[...byDay.values()].map((l) => summarize(l).expense));
  const weekdays = weekStart === 1 ? [...WEEKDAYS_SHORT.slice(1), WEEKDAYS_SHORT[0]] : WEEKDAYS_SHORT;

  const dayTx = selected ? byDay.get(selected) ?? [] : [];
  const dayTotals = summarize(dayTx);

  return (
    <>
      <PageHeader title="Calendário" />

      <section className="block">
        <header className="cal-head">
          <div className="cal-nav">
            <button type="button" className="icon-btn" aria-label="Mês anterior" onClick={() => goTo(addMonths(month, -1))}>
              <IconChevronLeft />
            </button>
            <h2 key={month} className={`cal-nav__title serif${slide}`} aria-live="polite">{monthLabel(month, 'long').toLowerCase()}</h2>
            <button type="button" className="icon-btn" aria-label="Próximo mês" onClick={() => goTo(addMonths(month, 1))}>
              <IconChevronRight />
            </button>
            {month !== monthKeyOf(new Date()) && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => goTo(monthKeyOf(new Date()))}>Hoje</button>
            )}
          </div>
          <dl className="cal-summary">
            <div><dt>Entrou</dt><dd className="is-positive">{formatBRL(income)}</dd></div>
            <div><dt>Saiu</dt><dd>{formatBRL(expense)}</dd></div>
            <div><dt>Saldo</dt><dd className={totals.net >= 0 ? 'is-positive' : 'is-negative'}>{formatSigned(net)}</dd></div>
          </dl>
        </header>

        <div className="cal-layout">
          <div className="cal-sheet" role="grid" aria-label={`Calendário de ${monthLabel(month, 'long')}`}>
            <div className="cal-sheet__weekdays" role="row">
              {weekdays.map((w) => <div key={w} role="columnheader" className="cal-weekday">{w}</div>)}
            </div>
            {/* `key` remonta as semanas a cada mês: elas entram do lado para onde se navegou, uma após a outra */}
            <div key={month} className={`cal-sheet__weeks${slide}`} role="rowgroup">
              {Array.from({ length: grid.length / 7 }, (_, row) => (
                <div key={row} className="cal-week" role="row" style={{ '--row': row } as React.CSSProperties}>
                  {grid.slice(row * 7, row * 7 + 7).map(({ day, outside }) => {
                    const list = outside ? [] : byDay.get(day) ?? [];
                    const s = summarize(list);
                    const label = `${formatDayHeading(day)}: ${list.length ? `saiu ${formatBRL(s.expense)}, entrou ${formatBRL(s.income)}` : 'sem lançamentos'}`;
                    const cls = [
                      'cal-day',
                      day === todayKey && 'is-today',
                      day === selected && 'is-selected',
                      outside && 'is-outside',
                      day > todayKey && 'is-future',
                    ].filter(Boolean).join(' ');
                    return (
                      <div key={day} role="gridcell" aria-selected={day === selected}>
                        <button type="button" className={cls} onClick={() => pick(day)} aria-label={label}>
                          <span className="cal-day__num serif">
                            {Number(day.slice(8))}
                            {s.income > 0 && <i className="cal-day__in" aria-hidden="true" />}
                          </span>
                          {s.expense > 0 && (
                            <>
                              <span className="cal-day__amt">{formatNumberCompact(s.expense)}</span>
                              <span className="cal-day__ink" aria-hidden="true"><i style={{ width: `${Math.max(8, (s.expense / maxExpense) * 100)}%` }} /></span>
                            </>
                          )}
                          {!s.expense && s.income > 0 && <span className="cal-day__amt is-positive">+{formatNumberCompact(s.income)}</span>}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            <p className="cal-legend">
              <span className="cal-legend__ink" aria-hidden="true"><i /></span> quanto saiu no dia
              <span className="cal-legend__in" aria-hidden="true" /> teve entrada
            </p>
          </div>

          <aside className="cal-panel" ref={panelRef} aria-live="polite">
            {selected ? (
              <div key={selected} className="cal-panel__inner">
                <header className="cal-panel__head">
                  <h3 className="cal-panel__title serif">{formatDayHeading(selected).replace(/ de \d{4}$/, '')}</h3>
                  {dayTx.length > 0 && (
                    <p className="cal-panel__totals">
                      {dayTotals.expense > 0 && <span>saiu {formatBRL(dayTotals.expense)}</span>}
                      {dayTotals.income > 0 && <span className="is-positive">entrou {formatBRL(dayTotals.income)}</span>}
                    </p>
                  )}
                </header>
                {dayTx.length ? (
                  <div className="ledger">
                    {dayTx.map((t) => <LedgerRow key={t.id} tx={t} onOpen={() => actions.open(t)} />)}
                  </div>
                ) : (
                  <p className="cal-panel__empty">Nada lançado neste dia.</p>
                )}
                <button type="button" className="btn btn--ghost btn--sm cal-panel__add" onClick={() => actions.create({ date: selected })}>
                  <IconPlus size={14} /> Lançar neste dia
                </button>
              </div>
            ) : (
              <p className="cal-panel__empty cal-panel__hint">Toque em um dia para ver o que entrou e saiu.</p>
            )}
          </aside>
        </div>
      </section>
      {actions.dialogs}
    </>
  );
}
