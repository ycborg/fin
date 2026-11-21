import { useRef, useState } from 'react';
import { ConfirmDialog, Modal } from '../components/Modal';
import { TransactionFormModal } from '../components/TransactionForm';
import { TxSheet } from '../components/TxSheet';
import { useData, type RemoveScope, type SavePlan } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { formatBRL } from '../lib/format';
import { estimateGroupTotal, groupInstallments, groupToDraft, isIncompleteGroup } from '../lib/installments';
import type { Transaction, TxDraft } from '../types';

/** Chamadas opcionais de quem abriu o formulário: ao salvar e ao fechar (saved = true se gravou). */
export interface CreateCallbacks {
  onSaved?: (txs: Transaction[]) => void;
  onClose?: (saved: boolean) => void;
}

/** O api.ts lança esta mensagem no estouro do tempo-limite; ela é clara o bastante para ir ao usuário. */
const TIMEOUT_MSG = 'A conexão demorou demais. Tente de novo.';
const timeoutMessage = (e: unknown) => (e instanceof Error && e.message === TIMEOUT_MSG ? TIMEOUT_MSG : null);

interface FormState {
  editing?: Transaction;
  initial?: Partial<TxDraft>;
  groupSize?: number;
  incomplete?: boolean;
  groupTotal?: number;
  callbacks?: CreateCallbacks;
}

/**
 * Centraliza o fluxo de criar / editar / excluir transações com seus diálogos,
 * para que cada página apenas chame `open(tx)`, `create()`, `edit(tx)` ou `remove(tx)`.
 *
 * `open(tx)` mostra a folha de detalhe; editar e excluir partem dela.
 *
 * Parcelas: editar abre a compra inteira (valor total + nº de parcelas);
 * excluir pergunta se remove só a parcela ou todas.
 */
export function useTransactionActions() {
  const { planSave, addTransaction, updateTransaction, removeTransaction, getGroup } = useData();
  const notify = useToast();
  const [form, setForm] = useState<FormState | null>(null);
  const formRef = useRef(form);
  formRef.current = form;
  const [toDelete, setToDelete] = useState<Transaction | null>(null);
  const [detail, setDetail] = useState<Transaction | null>(null);
  // Cada gravação vai até o servidor: bloqueia um segundo envio enquanto a primeira não volta.
  const [saving, setSaving] = useState(false);
  // Última gravação que falhou, com os ids já gerados: "Salvar" de novo no mesmo formulário e com o
  // mesmo rascunho reenvia os mesmos ids, e o servidor não duplica se a primeira tiver gravado.
  const attempt = useRef<{ form: FormState; key: string; plan: SavePlan } | null>(null);

  const doDelete = async (tx: Transaction, scope: RemoveScope = 'single') => {
    try {
      await removeTransaction(tx.id, scope);
      notify(
        scope === 'group' ? `Todas as parcelas de "${tx.description}" foram excluídas.` : `"${tx.description}" excluída.`,
        'negative',
      );
    } catch (e) {
      notify(timeoutMessage(e) ?? 'Não foi possível excluir. Tente de novo.', 'negative');
    }
  };

  const open = (tx: Transaction) => setDetail(tx);
  const create = (initial?: Partial<TxDraft>, callbacks?: CreateCallbacks) => setForm({ initial, callbacks });

  const edit = (tx: Transaction) => {
    const group = tx.groupId ? getGroup(tx.groupId) : [];
    if (group.length) setForm({
        editing: tx,
        initial: groupToDraft(group),
        groupSize: group.length,
        incomplete: isIncompleteGroup(group),
        groupTotal: groupInstallments(group),
      });
    else setForm({ editing: tx, initial: tx });
  };

  // Toda exclusão pede confirmação; em parcelas, o usuário também escolhe o escopo.
  const remove = (tx: Transaction) => setToDelete(tx);

  const closeForm = (saved: boolean) => {
    form?.callbacks?.onClose?.(saved);
    setForm(null);
  };

  const submit = async (draft: TxDraft) => {
    if (saving || !form) return;
    const started = form;
    const key = JSON.stringify(draft);
    const prev = attempt.current;
    const plan = prev && prev.form === started && prev.key === key ? prev.plan : planSave(draft, started.editing?.id);
    if (!plan) {
      notify('Esse lançamento não existe mais.', 'negative');
      return closeForm(false);
    }
    attempt.current = { form: started, key, plan };
    setSaving(true);
    try {
      let savedTxs: Transaction[] = [];
      if (started.editing) {
        await updateTransaction(started.editing.id, draft, plan);
        notify(started.groupSize ? 'Compra parcelada atualizada.' : 'Transação atualizada.', 'positive');
      } else {
        savedTxs = await addTransaction(draft, plan);
        notify(
          savedTxs.length > 1 ? `Compra registrada em ${savedTxs.length} parcelas mensais.` : 'Transação registrada.',
          'positive',
        );
      }
      attempt.current = null;
      started.callbacks?.onSaved?.(savedTxs);
      // Só fecha se ainda for o mesmo formulário (outro pode ter sido aberto no meio).
      if (formRef.current === started) {
        started.callbacks?.onClose?.(true);
        setForm(null);
      }
    } catch (e) {
      notify(timeoutMessage(e) ?? 'Não foi possível salvar. Verifique a conexão e tente de novo.', 'negative');
    } finally {
      setSaving(false);
    }
  };

  const deleteGroup = toDelete?.groupId ? getGroup(toDelete.groupId) : [];

  const dialogs = (
    <>
      <TxSheet
        tx={detail}
        group={detail?.groupId ? getGroup(detail.groupId) : []}
        onClose={() => setDetail(null)}
        onEdit={(tx) => {
          setDetail(null);
          edit(tx);
        }}
        onDelete={(tx) => {
          setDetail(null);
          remove(tx);
        }}
      />
      <TransactionFormModal
        open={!!form}
        onClose={() => closeForm(false)}
        onSubmit={submit}
        saving={saving}
        initial={form?.initial}
        locked={form?.incomplete}
        title={form?.groupSize ? 'Editar compra parcelada' : form?.editing ? 'Editar transação' : 'Nova transação'}
        subtitle={
          form?.incomplete
            ? `Algumas parcelas foram excluídas: restam ${form.groupSize} de ${form.groupTotal}. Valor e datas ficam como estão; dá para mudar descrição, categoria e tipo.`
            : form?.groupSize
              ? `As alterações valem para todas as ${form.groupSize} parcelas.`
              : undefined
        }
      />

      {/* Exclusão simples */}
      <ConfirmDialog
        open={!!toDelete && !toDelete.groupId}
        title="Excluir transação"
        message={<>Deseja excluir <strong>{toDelete?.description}</strong>? Esta ação não pode ser desfeita.</>}
        confirmLabel="Excluir"
        danger
        onCancel={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) doDelete(toDelete);
          setToDelete(null);
        }}
      />

      {/* Exclusão de parcela: escolha do escopo */}
      <Modal
        open={!!toDelete?.groupId}
        onClose={() => setToDelete(null)}
        title="Excluir parcela"
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setToDelete(null)}>Cancelar</button>
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => {
                if (toDelete) doDelete(toDelete, 'single');
                setToDelete(null);
              }}
            >
              Só esta parcela
            </button>
            <button
              type="button"
              className="btn btn--danger"
              data-autofocus
              onClick={() => {
                if (toDelete) doDelete(toDelete, 'group');
                setToDelete(null);
              }}
            >
              Todas ({deleteGroup.length})
            </button>
          </>
        }
      >
        <p className="text-secondary">
          <strong>{toDelete?.description}</strong> é a parcela {toDelete?.installmentIndex}/{toDelete?.installments} de uma
          compra de {isIncompleteGroup(deleteGroup) ? 'cerca de ' : ''}{formatBRL(estimateGroupTotal(deleteGroup))}. O que deseja excluir?
        </p>
      </Modal>
    </>
  );

  return { open, create, edit, remove, dialogs };
}
