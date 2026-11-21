import { getCategory } from '../data/categories';
import { CategoryIcon } from './CategoryIcon';
import { formatNumber } from '../lib/format';
import type { Transaction } from '../types';

/**
 * Linha de livro-caixa: ícone da categoria (na cor dela), descrição, categoria/parcela e valor.
 * A linha inteira é o alvo de toque; editar e excluir ficam na folha de detalhe.
 * Saída não é vermelha (gastar é normal); só entrada ganha cor.
 */
export function LedgerRow({ tx, onOpen }: { tx: Transaction; onOpen: () => void }) {
  const c = getCategory(tx.category);
  const income = tx.type === 'income';
  const parcela = tx.installments >= 2 && tx.installmentIndex ? ` · parcela ${tx.installmentIndex}/${tx.installments}` : '';
  return (
    <button type="button" className="ledger-row" onClick={onOpen}>
      <span className="ledger-row__glyph" aria-hidden="true" style={{ color: c.color }}>
        <CategoryIcon id={c.id} />
      </span>
      <span className="ledger-row__main">
        <span className="ledger-row__title">{tx.description}</span>
        <span className="ledger-row__meta">{c.name}{parcela}</span>
      </span>
      <span className={`ledger-row__amount${income ? ' is-positive' : ''}`}>
        <span className="sr-only">{income ? 'Entrada de' : 'Saída de'} R$ </span>
        <span aria-hidden="true">{income ? '+ ' : '− '}</span>
        {formatNumber(tx.amount)}
      </span>
    </button>
  );
}
