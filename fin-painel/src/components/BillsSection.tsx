import { useRef, useState } from 'react';
import { getCategory } from '../data/categories';
import type { BillStatus } from '../lib/bills';
import { dayKeyOf, formatBRL, formatNumber } from '../lib/format';
import type { Bill, Transaction } from '../types';
import { CategoryIcon } from './CategoryIcon';
import { IconCheck } from './Icons';

interface Props {
  statuses: BillStatus[];
  /** Quantas contas fixas o histórico sugere e ainda não foram decididas. */
  suggestions: number;
  onManage: () => void;
  onRegister: (bill: Bill) => Promise<void>;
  onOpen: (tx: Transaction) => void;
}

const dm = (iso: string) => `${Number(iso.slice(8, 10))}/${iso.slice(5, 7)}`;

/**
 * "Contas do mês": cada conta fixa com a situação no mês.
 * Paga → mostra quando (toque abre o lançamento). Não paga → botão "Registrar",
 * que lança com o valor previsto e a data de hoje.
 */
export function BillsSection({ statuses, suggestions, onManage, onRegister, onOpen }: Props) {
  // Uma trava por conta: registrar uma não bloqueia as outras, mas o duplo clique na mesma é ignorado.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const locks = useRef(new Set<string>());
  const register = async (bill: Bill) => {
    if (locks.current.has(bill.id)) return;
    locks.current.add(bill.id);
    setBusy(new Set(locks.current));
    try {
      await onRegister(bill);
    } finally {
      locks.current.delete(bill.id);
      setBusy(new Set(locks.current));
    }
  };

  // Lançamento com data depois de hoje ainda não aconteceu: aparece como agendado
  const todayKey = dayKeyOf(new Date());

  let paid = 0;
  let toPay = 0;
  for (const s of statuses) {
    if (s.bill.type !== 'expense') continue;
    if (s.paid) paid += s.paid.amount;
    else toPay += s.bill.amount;
  }

  return (
    <section className="block">
      <header className="block__head">
        <h2 className="block__title serif">Contas do mês</h2>
        <button type="button" className="block__link block__link--btn" onClick={onManage}>
          {statuses.length ? 'Gerenciar' : 'Configurar'}
        </button>
      </header>

      {statuses.length ? (
        <>
          <ul className="bills">
            {statuses.map(({ bill, paid: tx, late, due }) => {
              const c = getCategory(bill.category);
              const income = bill.type === 'income';
              const scheduled = tx ? tx.date.slice(0, 10) > todayKey : false;
              const meta = tx
                ? scheduled
                  ? `agendado para ${dm(tx.date)}`
                  : `${income ? 'recebido' : 'pago'} em ${dm(tx.date)}`
                : late
                  ? `era dia ${Number(due.slice(8, 10))}`
                  : `${income ? 'previsto' : 'vence'} dia ${Number(due.slice(8, 10))}`;
              const amount = tx ? tx.amount : bill.amount;
              const main = (
                <>
                  <span className="bill__glyph" style={{ color: c.color }} aria-hidden="true"><CategoryIcon id={c.id} /></span>
                  <span className="bill__main">
                    <span className="bill__name">{bill.description}</span>
                    <span className={`bill__meta${late ? ' is-negative' : ''}`}>{meta}</span>
                  </span>
                  <span className={`bill__amount${income ? ' is-positive' : ''}`}>{income ? '+ ' : ''}{formatNumber(amount)}</span>
                </>
              );
              return (
                <li key={bill.id} className={`bill${tx ? ' is-paid' : ''}`}>
                  {tx ? (
                    <button type="button" className="bill__row" onClick={() => onOpen(tx)}>
                      {main}
                      <span className="bill__done" aria-label={income ? 'Recebido' : 'Pago'}><IconCheck size={16} /></span>
                    </button>
                  ) : (
                    <div className="bill__row">
                      {main}
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm bill__register"
                        disabled={busy.has(bill.id)}
                        onClick={() => register(bill)}
                        aria-label={`Registrar ${bill.description}: ${formatBRL(bill.amount)}`}
                      >
                        {busy.has(bill.id) ? '…' : 'Registrar'}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {(paid > 0 || toPay > 0) && (
            <p className="bills__total">
              <span>{formatBRL(paid)} pago</span>
              <span>{toPay > 0 ? `${formatBRL(toPay)} a pagar` : 'tudo pago'}</span>
            </p>
          )}
        </>
      ) : (
        <div className="bills__empty">
          <p className="text-secondary">
            {suggestions
              ? `Encontrei ${suggestions} ${suggestions === 1 ? 'gasto que se repete' : 'gastos que se repetem'} todo mês no seu histórico.`
              : 'Cadastre o que se repete todo mês (assinaturas, internet, salário) para acompanhar o que já foi pago.'}
          </p>
          <button type="button" className="btn btn--secondary btn--sm" onClick={onManage}>
            {suggestions ? 'Ver sugestões' : 'Nova conta fixa'}
          </button>
        </div>
      )}
    </section>
  );
}
