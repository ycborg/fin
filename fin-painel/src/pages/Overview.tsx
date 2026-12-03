import { useMemo, useState } from 'react';
import { EvolutionChart } from '../components/charts/EvolutionChart';
import { IconBell, IconPlus } from '../components/Icons';
import { NotificationsDialog } from '../components/NotificationsDialog';
import { LedgerRow } from '../components/LedgerRow';
import { EmptyState } from '../components/PageHeader';
import { useData } from '../context/DataContext';
import { getCategory } from '../data/categories';
import { ROUTES } from '../hooks/useHashRoute';
import { useTransactionActions } from '../hooks/useTransactionActions';
import { AverageNote } from '../components/AverageNote';
import { BillsManager } from '../components/BillsManager';
import { BillsSection } from '../components/BillsSection';
import { useToast } from '../context/ToastContext';
import { billsForMonth, forecastMonth, suggestBills } from '../lib/bills';
import { compareToAverage, expensesByCategory, monthlyAverageByCategory, monthlySeries, summarize } from '../lib/finance';
import { addMonths, amountParts, formatBRL, formatSigned, monthKey, monthKeyOf, monthLabel, monthName, toLocalISO } from '../lib/format';
import { openPurchases } from '../lib/installments';
import { KEYS, readJSON, writeJSON } from '../lib/storage';

import type { Bill } from '../types';

type ChartMonths = 6 | 12;

/** Início: saldo do mês, evolução, para onde foi o dinheiro, parcelas em aberto e últimos lançamentos. */
export function Overview() {
  const { transactions, bills, addTransaction } = useData();
  const actions = useTransactionActions();
  const notify = useToast();
  const [managing, setManaging] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [chartMonths, setChartMonths] = useState<ChartMonths>(() => (readJSON<number>(KEYS.chartMonths, 6) === 12 ? 12 : 6));
  const changeMonths = (m: ChartMonths) => {
    setChartMonths(m);
    writeJSON(KEYS.chartMonths, m);
  };

  const now = new Date();
  const today = toLocalISO(now).slice(0, 10);
  const currentKey = monthKeyOf(now);
  const prevKey = addMonths(currentKey, -1);
  // Parcelas futuras já estão gravadas: tudo aqui considera só o que aconteceu até hoje.
  const past = useMemo(() => transactions.filter((t) => t.date.slice(0, 10) <= today), [transactions, today]);
  const monthTx = past.filter((t) => monthKey(t.date) === currentKey);
  const month = summarize(monthTx);

  // Mesmo período do mês anterior (do dia 1 até o mesmo dia de hoje)
  const sameDayPrev = `${prevKey}-${today.slice(8, 10)}`;
  const prevTx = past.filter((t) => monthKey(t.date) === prevKey && t.date.slice(0, 10) <= sameDayPrev);
  const prev = summarize(prevTx);
  const diff = month.net - prev.net;

  const series = monthlySeries(past, currentKey, chartMonths);
  const recent = past.slice(0, 6);
  const open = openPurchases(transactions, today);
  const perMonth = open.reduce((acc, p) => acc + p.monthly, 0);

  const shares = expensesByCategory(monthTx).slice(0, 5);
  // Média mensal de cada categoria nos 12 meses fechados antes deste
  const average = useMemo(() => monthlyAverageByCategory(past, currentKey), [past, currentKey]);

  // Contas fixas do mês e a previsão do saldo no último dia
  // Usa todos os lançamentos: conta paga com data futura no mês conta como agendada, não como "a pagar"
  const billStatuses = useMemo(() => billsForMonth(bills, transactions, currentKey, today), [bills, transactions, currentKey, today]);
  const suggestions = useMemo(() => suggestBills(past, bills, currentKey), [past, bills, currentKey]);
  const forecast = forecastMonth(month.net, billStatuses, transactions, currentKey, today);
  const pendingOut = forecast.billsToPay + forecast.scheduledOut;
  const pendingIn = forecast.billsToReceive + forecast.scheduledIn;
  const registerBill = async (bill: Bill) => {
    try {
      await addTransaction({ description: bill.description, amount: bill.amount, type: bill.type, category: bill.category, date: today, installments: 1, billId: bill.id });
      notify(`${bill.description} registrado.`, 'positive');
    } catch {
      notify('Não foi possível registrar. Tente de novo.', 'negative');
    }
  };

  const { int, cents } = amountParts(month.net);
  const spentPct = month.income > 0 ? Math.round((month.expense / month.income) * 100) : null;

  return (
    <>
      <header className="page-top">
        <h1 className="page-top__title serif">
          {monthLabel(currentKey, 'long').split(' de ')[0]} <small>{currentKey.slice(0, 4)}</small>
        </h1>
        <div className="page-top__actions">
          <button type="button" className="icon-btn" onClick={() => setNotifOpen(true)} aria-label="Notificações" title="Notificações">
            <IconBell />
          </button>
          <button type="button" className="btn btn--primary page-top__add" onClick={() => actions.create()} aria-label="Novo lançamento">
            <IconPlus size={16} /> <span>Lançamento</span>
          </button>
        </div>
      </header>
      <NotificationsDialog open={notifOpen} onClose={() => setNotifOpen(false)} />

      <section className="hero" aria-label="Saldo do mês">
        <div>
          <p className="eyebrow">Saldo do mês até hoje</p>
          <p className={`hero__value serif ${month.net >= 0 ? 'is-up' : 'is-down'}`}>
            <span className="hero__sign">{month.net >= 0 ? '+' : '−'}</span>
            <span className="hero__cur">R$</span>{int}<span className="hero__cents">,{cents}</span>
          </p>
          {prevTx.length > 0 && (
            <p className="hero__note">
              <b className={diff >= 0 ? 'is-positive' : 'is-negative'}>{formatBRL(Math.abs(diff))} a {diff >= 0 ? 'mais' : 'menos'}</b>
              {' '}que em {monthName(prevKey)} no mesmo dia
            </p>
          )}
          {(pendingOut > 0 || pendingIn > 0) && (
            <p className="hero__forecast">
              Previsão para o fim do mês:{' '}
              <b className={forecast.net >= 0 ? 'is-positive' : 'is-negative'}>{formatSigned(forecast.net)}</b>
              <small>
                {[pendingOut > 0 && `faltam sair ${formatBRL(pendingOut)}`, pendingIn > 0 && `entrar ${formatBRL(pendingIn)}`].filter(Boolean).join(' e ')}
              </small>
            </p>
          )}
        </div>

        <div className="hero__flow" aria-label="Quanto das entradas já saiu">
          <div className="flow-track"><div className="flow-track__out" style={{ width: `${Math.min(100, spentPct ?? 100)}%` }} /></div>
          <div className="flow-row">
            <span>Saiu <b>{formatBRL(month.expense)}</b></span>
            {spentPct != null && <span>{spentPct}% do que entrou</span>}
            <span>Entrou <b className="is-positive">{formatBRL(month.income)}</b></span>
          </div>
        </div>

        <dl className="hero__kv">
          <div><dt>Entrou</dt><dd className="serif is-positive">{formatBRL(month.income)}</dd></div>
          <div><dt>Saiu</dt><dd className="serif">{formatBRL(month.expense)}</dd></div>
          <div><dt>Parcelas/mês</dt><dd className="serif">{formatBRL(perMonth)}</dd></div>
        </dl>
      </section>

      <div className="home-grid">
        <div className="home-grid__main">
          <section className="block">
            <header className="block__head">
              <h2 className="block__title serif">Evolução</h2>
              <div className="segmented" role="radiogroup" aria-label="Período do gráfico">
                {([6, 12] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={chartMonths === m}
                    className={`segmented__item${chartMonths === m ? ' is-active' : ''}`}
                    onClick={() => changeMonths(m)}
                  >
                    {m} meses
                  </button>
                ))}
              </div>
            </header>
            <EvolutionChart data={series} partialLast />
          </section>

          <section className="block">
            <header className="block__head">
              <h2 className="block__title serif">Últimos lançamentos</h2>
              <a className="block__link" href={`#${ROUTES.transactions}`}>Ver todos</a>
            </header>
            {recent.length ? (
              <div className="ledger">
                {recent.map((t) => <LedgerRow key={t.id} tx={t} onOpen={() => actions.open(t)} />)}
              </div>
            ) : (
              <EmptyState title="Nenhum lançamento ainda">Registre o primeiro pelo botão “Lançamento”.</EmptyState>
            )}
          </section>
        </div>

        <aside className="home-grid__side">
          <BillsSection
            statuses={billStatuses}
            suggestions={suggestions.length}
            onManage={() => setManaging(true)}
            onRegister={registerBill}
            onOpen={(t) => actions.open(t)}
          />

          <section className="block">
            <header className="block__head">
              <h2 className="block__title serif">Para onde foi</h2>
              <a className="block__link" href={`#${ROUTES.categories}`}>Categorias</a>
            </header>
            {shares.length ? (
              <ul className="spend-bars">
                {shares.map((s, i) => {
                  const c = getCategory(s.category);
                  const vs = compareToAverage(s.total, average.byCategory.get(s.category), average.months);
                  return (
                    <li key={s.category} className={i === 0 ? 'is-top' : undefined}>
                      <span className="spend-bars__name">{c.name}</span>
                      <span className="spend-bars__value">{formatBRL(s.total)}</span>
                      <span className="spend-bars__track"><i style={{ width: `${(s.total / shares[0].total) * 100}%` }} /></span>
                      <span className="spend-bars__meta">
                        {Math.round(s.pct * 100)}% do mês{vs && <> · <AverageNote vs={vs} months={average.months} /></>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-secondary">Nenhuma saída neste mês ainda.</p>
            )}
          </section>

          <section className="block">
            <header className="block__head">
              <h2 className="block__title serif">Parcelas em aberto</h2>
              {open.length > 0 && <span className="block__link">{formatBRL(perMonth)}/mês</span>}
            </header>
            {open.length ? (
              <ul className="installments">
                {open.map((p) => (
                  <li key={p.groupId}>
                    <span>{p.description}</span>
                    <span className="installments__value">{formatBRL(p.monthly)}</span>
                    <span className="installments__meta">
                      {p.paid} de {p.installments} · termina em {monthLabel(p.endKey)}
                    </span>
                    <span className="installments__dots" aria-hidden="true">
                      {Array.from({ length: Math.min(p.installments, 24) }, (_, i) => (
                        <i key={i} className={i < p.paid - 1 ? 'is-paid' : i === p.paid - 1 ? 'is-current' : undefined} />
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-secondary">Nenhuma compra parcelada em andamento.</p>
            )}
          </section>
        </aside>
      </div>
      <BillsManager open={managing} onClose={() => setManaging(false)} suggestions={suggestions} />
      {actions.dialogs}
    </>
  );
}
