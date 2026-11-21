import { useEffect, useMemo, useRef, useState } from 'react';
import { CategoryPicker } from '../components/CategoryPicker';
import { IconChevronLeft, IconChevronRight, IconClose, IconDownload, IconPlus, IconSearch } from '../components/Icons';
import { LedgerRow } from '../components/LedgerRow';
import { EmptyState, PageHeader } from '../components/PageHeader';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useTransactionActions } from '../hooks/useTransactionActions';
import { exportCSV, exportPDF } from '../lib/export';
import { groupByDay, summarize } from '../lib/finance';
import { addMonths, dayKey, dayKeyOf, formatBRL, formatDate, formatDayHeading, formatSigned, monthKeyOf, monthLabel, normalizeText, yearKey } from '../lib/format';
import { peekTransactionsPreset, takeTransactionsPreset } from '../lib/openTransactions';
import type { CategoryId, Transaction } from '../types';

type TypeFilter = 'all' | 'income' | 'expense';
type Granularity = 'all' | 'day' | 'month' | 'year';

interface Filters {
  type: TypeFilter;
  category: CategoryId | 'all';
  granularity: Granularity;
  day: string;
  month: string;
  year: string;
  query: string;
}

/** Aplica todos os filtros simultaneamente (tipo + categoria + período + busca). */
function applyFilters(txs: readonly Transaction[], f: Filters): Transaction[] {
  const q = normalizeText(f.query.trim());
  return txs.filter((t) => {
    if (f.type !== 'all' && t.type !== f.type) return false;
    if (f.category !== 'all' && t.category !== f.category) return false;
    // Com texto na busca, o período é ignorado: procura em tudo.
    if (!q) {
      if (f.granularity === 'day' && dayKey(t.date) !== f.day) return false;
      if (f.granularity === 'month' && !t.date.startsWith(f.month)) return false;
      if (f.granularity === 'year' && yearKey(t.date) !== f.year) return false;
    }
    if (q && !normalizeText(t.description).includes(q)) return false;
    return true;
  });
}

function periodLabel(f: Filters): string {
  if (f.query.trim()) return 'Busca em todo o período';
  switch (f.granularity) {
    case 'day': return formatDate(f.day);
    case 'month': return monthLabel(f.month, 'long');
    case 'year': return `Ano de ${f.year}`;
    default: return 'Todo o período';
  }
}

/** Lançamentos: livro-caixa agrupado por dia, com busca e filtros recolhíveis no celular. */
export function Transactions() {
  const { transactions } = useData();
  const notify = useToast();
  const actions = useTransactionActions();
  const now = new Date();
  const defaults = (): Filters => ({
    type: 'all',
    category: 'all',
    granularity: 'month',
    day: dayKeyOf(now),
    month: monthKeyOf(now),
    year: String(now.getFullYear()),
    query: '',
  });
  // Vindo de Categorias (toque numa categoria): abre com aquela categoria e período, e com os filtros à vista
  const [filters, setFilters] = useState<Filters>(() => {
    const p = peekTransactionsPreset();
    return p ? { ...defaults(), ...p } : defaults();
  });
  const [exportOpen, setExportOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(() => !!peekTransactionsPreset());
  // Consome depois de montar (no modo estrito do React o inicializador roda duas vezes)
  useEffect(() => { takeTransactionsPreset(); }, []);
  const exportRef = useRef<HTMLDivElement>(null);

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((f) => ({ ...f, [key]: value }));

  const filtered = useMemo(() => applyFilters(transactions, filters), [transactions, filters]);
  const totals = summarize(filtered);
  const groups = useMemo(() => [...groupByDay(filtered).entries()], [filtered]);
  const years = useMemo(() => {
    const set = new Set(transactions.map((t) => yearKey(t.date)));
    set.add(String(now.getFullYear()));
    return [...set].sort().reverse();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transactions]);

  useEffect(() => {
    if (!exportOpen) return;
    const close = (e: MouseEvent) => !exportRef.current?.contains(e.target as Node) && setExportOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setExportOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [exportOpen]);

  const doExport = (kind: 'csv' | 'pdf') => {
    setExportOpen(false);
    if (!filtered.length) return notify('Não há transações para exportar com os filtros atuais.');
    if (kind === 'csv') {
      exportCSV(filtered, `fin-transacoes-${filters.granularity === 'all' || filters.query.trim() ? 'todas' : periodLabel(filters).replace(/\W+/g, '-').toLowerCase()}.csv`);
      notify(`${filtered.length} transações exportadas em CSV.`, 'positive');
    } else if (!exportPDF(filtered, periodLabel(filters))) {
      notify('Permita pop-ups para gerar o PDF.', 'negative');
    }
  };

  // Qualquer coisa diferente da visão padrão (mês atual, tudo, sem busca)
  const hasActiveFilters =
    filters.type !== 'all' || filters.category !== 'all' || !!filters.query.trim() ||
    filters.granularity !== 'month' || filters.month !== monthKeyOf(now);
  const clearFilters = () => setFilters(defaults());
  // Filtros além do padrão (mês, todas as categorias e tipos), contados no botão "Filtros"
  const extraFilters = Number(filters.type !== 'all') + Number(filters.category !== 'all') + Number(filters.granularity !== 'month');

  return (
    <>
      <PageHeader
        title="Lançamentos"
        actions={
          <>
            <div className="menu" ref={exportRef}>
              <button type="button" className="btn btn--secondary" aria-haspopup="menu" aria-expanded={exportOpen} onClick={() => setExportOpen((o) => !o)} aria-label="Exportar">
                <IconDownload size={16} /> <span className="hide-sm">Exportar</span>
              </button>
              {exportOpen && (
                <div className="menu__list" role="menu">
                  <button type="button" role="menuitem" className="menu__item" onClick={() => doExport('csv')}>Planilha CSV</button>
                  <button type="button" role="menuitem" className="menu__item" onClick={() => doExport('pdf')}>Relatório PDF</button>
                </div>
              )}
            </div>
            <button type="button" className="btn btn--primary" onClick={() => actions.create()} aria-label="Novo lançamento">
              <IconPlus size={16} /> <span className="hide-sm">Lançamento</span>
            </button>
          </>
        }
      />

      <section className="tx-tools" aria-label="Busca e filtros">
        <div className="tx-tools__bar">
          <div className="filters__search">
            <IconSearch size={16} className="filters__search-icon" />
            <label htmlFor="tx-search" className="sr-only">Buscar pela descrição</label>
            <input
              id="tx-search"
              type="search"
              className="input"
              placeholder="Buscar descrição"
              value={filters.query}
              onChange={(e) => set('query', e.target.value)}
            />
          </div>
          <button
            type="button"
            className={`btn btn--secondary tx-tools__toggle${filtersOpen ? ' is-open' : ''}`}
            aria-expanded={filtersOpen}
            aria-controls="tx-filters"
            onClick={() => setFiltersOpen((o) => !o)}
          >
            Filtros{extraFilters > 0 && <span className="count">{extraFilters}</span>}
          </button>
        </div>

        <div id="tx-filters" className={`tx-tools__filters${filtersOpen ? ' is-open' : ''}`}>
          <div className="segmented" role="radiogroup" aria-label="Tipo de movimentação">
            {(
              [
                ['all', 'Todas'],
                ['income', 'Entradas'],
                ['expense', 'Saídas'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={filters.type === value}
                className={`segmented__item${filters.type === value ? ' is-active' : ''}`}
                onClick={() => set('type', value)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="filters__field">
            <CategoryPicker includeAll label="Filtrar por categoria" value={filters.category} onChange={(v) => set('category', v)} />
          </div>

          <div className="filters__period">
            <label htmlFor="tx-granularity" className="sr-only">Intervalo temporal</label>
            <select id="tx-granularity" className="input filters__granularity" value={filters.granularity} onChange={(e) => set('granularity', e.target.value as Granularity)}>
              <option value="all">Todo o período</option>
              <option value="day">Dia</option>
              <option value="month">Mês</option>
              <option value="year">Ano</option>
            </select>
            {filters.granularity === 'day' && (
              <input type="date" className="input" aria-label="Dia" value={filters.day} onChange={(e) => e.target.value && set('day', e.target.value)} />
            )}
            {filters.granularity === 'year' && (
              <select className="input" aria-label="Ano" value={filters.year} onChange={(e) => set('year', e.target.value)}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            )}
          </div>
        </div>

        <div className="tx-tools__period">
          {filters.granularity === 'month' && !filters.query.trim() ? (
            <div className="stepper">
              <button type="button" className="icon-btn" aria-label="Mês anterior" onClick={() => set('month', addMonths(filters.month, -1))}><IconChevronLeft /></button>
              <span className="stepper__label serif" aria-live="polite">{monthLabel(filters.month, 'long').toLowerCase()}</span>
              <button type="button" className="icon-btn" aria-label="Próximo mês" onClick={() => set('month', addMonths(filters.month, 1))}><IconChevronRight /></button>
            </div>
          ) : (
            <span className="stepper__label serif" aria-live="polite">{periodLabel(filters).toLowerCase()}</span>
          )}
          {hasActiveFilters && (
            <button type="button" className="btn btn--ghost btn--sm tx-tools__clear" onClick={clearFilters}>
              <IconClose size={14} /> Limpar filtros
            </button>
          )}
          <span className="tx-tools__totals" aria-live="polite">
            <span>{filtered.length} {filtered.length === 1 ? 'lançamento' : 'lançamentos'}</span>
            <span className="is-positive">+ {formatBRL(totals.income)}</span>
            <span>− {formatBRL(totals.expense)}</span>
          </span>
        </div>
      </section>

      {groups.length ? (
        <div className="day-groups">
          {groups.map(([day, list]) => {
            const net = summarize(list).net;
            return (
              <section key={day} className="day-group" aria-label={formatDayHeading(day)}>
                <h2 className="day-group__title">
                  <span>{formatDayHeading(day).replace(/ de \d{4}$/, '')}</span>
                  <span className={net > 0 ? 'is-positive' : undefined}>{formatSigned(net)}</span>
                </h2>
                <div className="ledger">
                  {list.map((t) => <LedgerRow key={t.id} tx={t} onOpen={() => actions.open(t)} />)}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <EmptyState title="Nenhum lançamento encontrado">
          {hasActiveFilters ? (
            <button type="button" className="btn btn--ghost" onClick={clearFilters}>
              Limpar filtros
            </button>
          ) : (
            'Adicione o primeiro lançamento.'
          )}
        </EmptyState>
      )}
      {actions.dialogs}
    </>
  );
}
