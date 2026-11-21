import { useMemo, useState } from 'react';
import { DonutChart } from '../components/charts/DonutChart';
import { IconChevronLeft, IconChevronRight } from '../components/Icons';
import { EmptyState, PageHeader } from '../components/PageHeader';
import { useData } from '../context/DataContext';
import { getCategory } from '../data/categories';
import { AverageNote } from '../components/AverageNote';
import { compareToAverage, expensesByCategory, monthlyAverageByCategory } from '../lib/finance';
import { addMonths, formatBRL, formatPercent, monthKeyOf, monthLabel } from '../lib/format';
import { openTransactions } from '../lib/openTransactions';
import type { CategoryId } from '../types';

type Mode = 'month' | 'year';

/** Para onde vai o dinheiro: donut por categoria e lista com a comparação com a média. */
export function Categories() {
  const { transactions } = useData();
  const [mode, setMode] = useState<Mode>('month');
  const [month, setMonth] = useState(monthKeyOf(new Date()));
  const [year, setYear] = useState(new Date().getFullYear());
  const [active, setActive] = useState<string | null>(null);

  const prefix = mode === 'month' ? month : String(year);
  const label = mode === 'month' ? monthLabel(month, 'long') : `Ano de ${year}`;
  const shares = useMemo(() => expensesByCategory(transactions.filter((t) => t.date.startsWith(prefix))), [transactions, prefix]);
  const total = shares.reduce((acc, s) => acc + s.total, 0);

  const step = (delta: number) => (mode === 'month' ? setMonth((m) => addMonths(m, delta)) : setYear((y) => y + delta));
  // Ver os lançamentos da categoria no mesmo período (só saídas: é o que o gráfico soma)
  const open = (id: string) =>
    openTransactions({ category: id as CategoryId, type: 'expense', granularity: mode, month, year: String(year) });

  // Média mensal de cada categoria nos 12 meses fechados antes do mês exibido (só no modo mês)
  const average = useMemo(() => monthlyAverageByCategory(transactions, month), [transactions, month]);

  return (
    <>
      <PageHeader title="Categorias" />

      <section className="block">
        <header className="block__head">
          <div className="cal-nav">
            <button type="button" className="icon-btn" aria-label="Período anterior" onClick={() => step(-1)}><IconChevronLeft /></button>
            <h2 className="cal-nav__title serif" aria-live="polite">{label.toLowerCase()}</h2>
            <button type="button" className="icon-btn" aria-label="Próximo período" onClick={() => step(1)}><IconChevronRight /></button>
          </div>
          <div className="segmented" role="radiogroup" aria-label="Período">
            {(['month', 'year'] as const).map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} className={`segmented__item${mode === m ? ' is-active' : ''}`} onClick={() => setMode(m)}>
                {m === 'month' ? 'Mês' : 'Ano'}
              </button>
            ))}
          </div>
        </header>

        {shares.length ? (
          <div className="categories-layout">
            <DonutChart
              segments={shares.map((s) => {
                const c = getCategory(s.category);
                return { id: c.id, label: c.name, value: s.total, color: c.color };
              })}
              total={total}
              centerCaption={mode === 'month' ? 'Saiu no mês' : 'Saiu no ano'}
              activeId={active}
              onActiveChange={setActive}
              onOpen={open}
            />
            <ul className="cat-list" aria-label="Gastos por categoria">
              {shares.map((s) => {
                const c = getCategory(s.category);
                return (
                  // A lista abre com um toque ou clique (já mostra nome e valor; não há o que "espiar" antes)
                  <li
                    key={c.id}
                    role="link"
                    tabIndex={0}
                    aria-label={`Ver lançamentos de ${c.name}: ${formatBRL(s.total)}`}
                    className={`cat-row${active === c.id ? ' is-active' : ''}${active && active !== c.id ? ' is-dim' : ''}`}
                    onPointerEnter={(e) => e.pointerType === 'mouse' && setActive(c.id)}
                    onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
                    onClick={() => open(c.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        open(c.id);
                      }
                    }}
                  >
                    <div className="cat-row__head">
                      <span className="cat-row__name"><span className="dot" style={{ background: c.color }} />{c.name}</span>
                      <span className="cat-row__value">{formatBRL(s.total)}<IconChevronRight size={16} className="cat-row__go" /></span>
                    </div>
                    <div className="bar" role="progressbar" aria-label={`${c.name}: ${formatPercent(s.pct)} do total`} aria-valuenow={Math.round(s.pct * 100)} aria-valuemin={0} aria-valuemax={100}>
                      <span className="bar__fill" style={{ width: `${Math.max(1, s.pct * 100)}%`, background: c.color }} />
                    </div>
                    <div className="cat-row__meta">
                      <span>{s.count} {s.count === 1 ? 'lançamento' : 'lançamentos'} · {formatPercent(s.pct)}</span>
                      {mode === 'month' && <AverageNote vs={compareToAverage(s.total, average.byCategory.get(c.id), average.months)} months={average.months} />}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <EmptyState title="Sem despesas neste período">Navegue para outro período ou registre novas saídas.</EmptyState>
        )}
      </section>
    </>
  );
}

