import { getCategory } from '../data/categories';
import { amountParts, formatBRL, formatDayHeading, monthLabel, toLocalISO } from '../lib/format';
import { estimateGroupTotal, groupInstallments, missingInstallments, missingLabel } from '../lib/installments';
import type { Transaction } from '../types';
import { Modal } from './Modal';

interface Props {
  tx: Transaction | null;
  /** Todas as parcelas da mesma compra (vazio se for à vista). */
  group: Transaction[];
  onClose: () => void;
  onEdit: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
}

/**
 * Folha de detalhe de um lançamento. No celular o Modal vira folha inferior;
 * mostra o contexto da compra (quanto falta) e as ações com alvo de toque grande.
 */
export function TxSheet({ tx, group, onClose, onEdit, onDelete }: Props) {
  if (!tx) return null;
  const c = getCategory(tx.category);
  const income = tx.type === 'income';
  const { int, cents } = amountParts(tx.amount);
  const today = toLocalISO(new Date()).slice(0, 10);
  const future = group.filter((p) => p.date.slice(0, 10) > today);
  const total = group.reduce((acc, p) => acc + p.amount, 0);
  const last = group.length ? group[group.length - 1] : null;
  const missing = missingInstallments(group);

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={tx.description}
      footer={
        <div className="sheet-actions">
          <button type="button" className="btn btn--secondary" onClick={() => onEdit(tx)}>Editar</button>
          <button type="button" className="btn btn--danger" onClick={() => onDelete(tx)}>Excluir</button>
        </div>
      }
    >
      <p className="eyebrow">
        {income ? 'Entrada' : 'Saída'} · {c.name}
        {tx.installmentIndex ? ` · parcela ${tx.installmentIndex} de ${tx.installments}` : ''}
      </p>
      <p className={`sheet-amount serif${income ? ' is-positive' : ''}`}>
        <span className="sheet-amount__cur">R$</span>{int}<span className="sheet-amount__cents">,{cents}</span>
      </p>
      <dl className="sheet-facts">
        <dt>Data</dt>
        <dd>{formatDayHeading(tx.date)}</dd>
        {group.length > 1 && (
          <>
            {missing > 0 ? (
              <>
                {/* parcelas excluídas não vêm da API: o total é estimado */}
                <dt>Compra de</dt>
                <dd>{formatBRL(estimateGroupTotal(group))} em {groupInstallments(group)}x · {missingLabel(missing)}</dd>
              </>
            ) : (
              <>
                <dt>Compra total</dt>
                <dd>{formatBRL(total)} em {tx.installments}x</dd>
              </>
            )}
            <dt>{future.length ? 'Ainda faltam' : 'Situação'}</dt>
            <dd>
              {future.length
                ? `${future.length} ${future.length === 1 ? 'parcela' : 'parcelas'} · ${formatBRL(future.reduce((a, p) => a + p.amount, 0))}`
                : 'quitada'}
            </dd>
            {last && future.length > 0 && (
              <>
                <dt>Termina em</dt>
                <dd>{monthLabel(last.date.slice(0, 7), 'long').toLowerCase()}</dd>
              </>
            )}
          </>
        )}
      </dl>
    </Modal>
  );
}
